import type {StompSubscription} from '@stomp/stompjs';
import {getStompConnection, type StompConnection, subscribeStompConnection} from '@/lib/stompConnection';
import {BoardEngine} from './BoardEngine';
import {
    type BoardPermissions,
    boardTopic,
    type DrawingEvent,
    type DrawingMessage,
    type DrawingTool,
    fetchBoard,
    isFreehand,
    MAX_FRAME_COORDINATES,
    MAX_STROKE_COORDINATES,
    permissionsDestination,
    type Stroke,
    STROKE_DESTINATION,
    type StrokeFrame,
    UNDO_DESTINATION,
} from './protocol';

const FRAME_INTERVAL_MS = 80;
const ANSWER_TIMEOUT_MS = 10_000;
const CONFIRM_TIMEOUT_MS = 6_000;
/** Smaller movements than this, in board units, don't add a point. */
const MIN_DISTANCE = 2;

export interface BoardState {
    status: 'connecting' | 'ready' | 'unavailable';
    canDraw: boolean;
    canModerate: boolean;
    canUndo: boolean;
    isBlank: boolean;
}

export interface Pen {
    tool: DrawingTool;
    color: string;
    size: number;
}

interface CurrentStroke extends Pen {
    id: string;
    points: number[];
    /** How many of the coordinates have been sent. */
    sent: number;
}

const INITIAL_STATE: BoardState = {status: 'connecting', canDraw: false, canModerate: false, canUndo: false, isBlank: true};

/** The board that was closed last. Reopening it starts from this picture instead of blank paper. */
let lastClosed: {roomId: number; userId: number; strokes: Stroke[]; canModerate: boolean} | null = null;

const newStrokeId = () => Array.from(crypto.getRandomValues(new Uint8Array(12)), byte => byte.toString(16).padStart(2, '0')).join('');

/** Keeps one room's board in step with the server and sends what is drawn here. */
export class BoardSession {
    readonly engine: BoardEngine;
    onStrokeLost: (() => void) | null = null;

    private state = INITIAL_STATE;
    private readonly listeners = new Set<() => void>();
    private connection: StompConnection | null = null;
    private topic: StompSubscription | null = null;
    private stopWatchingConnection: (() => void) | null = null;
    /** Null while a snapshot is loading; events wait in the queue until it is here. */
    private revision: number | null = null;
    private queue: DrawingEvent[] = [];
    private loadId = 0;
    private answerTimer: ReturnType<typeof setTimeout> | null = null;
    private frameTimer: ReturnType<typeof setInterval> | null = null;
    private readonly confirmTimers = new Map<string, ReturnType<typeof setTimeout>>();
    private readonly undoing = new Set<string>();
    private current: CurrentStroke | null = null;

    constructor(private readonly roomId: number, private readonly userId: number) {
        this.engine = new BoardEngine(userId);
        if (lastClosed?.roomId === roomId && lastClosed.userId === userId) {
            this.engine.load(lastClosed.strokes, []);
            this.setState({canModerate: lastClosed.canModerate});
        }
    }

    subscribe = (listener: () => void) => {
        this.listeners.add(listener);
        return () => { this.listeners.delete(listener); };
    };

    getState = () => this.state;

    open() {
        this.stopWatchingConnection = subscribeStompConnection(() => this.connect());
        this.connect();
    }

    close() {
        this.endStroke();
        this.stopWatchingConnection?.();
        this.stopWatchingConnection = null;
        if (this.state.status === 'ready') {
            lastClosed = {
                roomId: this.roomId, userId: this.userId,
                strokes: this.engine.finishedStrokes, canModerate: this.state.canModerate,
            };
        }
        this.disconnect();
    }

    retry() {
        this.connect();
    }

    // --- Drawing ---

    get isDrawing() {
        return this.current !== null;
    }

    get currentLength() {
        return this.current?.points.length ?? 0;
    }

    startStroke(pen: Pen, x: number, y: number) {
        if (this.state.status !== 'ready' || !this.state.canDraw || !this.connection) return;
        this.endStroke();
        this.current = {...pen, id: newStrokeId(), points: isFreehand(pen.tool) ? [x, y] : [x, y, x, y], sent: 0};
        this.showCurrent();
        this.frameTimer = setInterval(() => this.sendFrame('DRAW'), FRAME_INTERVAL_MS);
    }

    moveStroke(x: number, y: number) {
        const stroke = this.current;
        if (!stroke) return;
        const {points} = stroke;
        if (!isFreehand(stroke.tool)) {
            points[2] = x;
            points[3] = y;
            stroke.sent = 0;
        } else {
            if (Math.hypot(x - points[points.length - 2], y - points[points.length - 1]) < MIN_DISTANCE) return;
            points.push(x, y);
            if (points.length >= MAX_STROKE_COORDINATES) {
                // Carry on from the same spot, so a very long stroke never just stops.
                this.startStroke({tool: stroke.tool, color: stroke.color, size: stroke.size}, x, y);
                return;
            }
        }
        this.showCurrent();
    }

    endStroke() {
        const stroke = this.current;
        if (!stroke) return;
        this.sendFrame('END');
        this.stopCurrent();
        this.confirmTimers.set(stroke.id, setTimeout(() => {
            this.confirmTimers.delete(stroke.id);
            if (!this.engine.hasLocal(stroke.id)) return;
            this.engine.removeLocal(stroke.id);
            this.onStrokeLost?.();
            void this.load();
        }, CONFIRM_TIMEOUT_MS));
    }

    cancelStroke() {
        const stroke = this.current;
        if (!stroke) return;
        this.publish(STROKE_DESTINATION, {...this.frameOf(stroke), points: [], phase: 'CANCEL'} satisfies StrokeFrame);
        this.stopCurrent();
        this.engine.removeLocal(stroke.id);
    }

    undo() {
        const strokeId = this.engine.lastOwnStroke(this.undoing);
        if (!strokeId || !this.state.canDraw) return;
        this.undoing.add(strokeId);
        this.publish(UNDO_DESTINATION, {roomId: this.roomId, strokeId});
        this.update();
    }

    /** Ask again after something about the room or the account changed. */
    refreshPermissions() {
        const connection = this.connection;
        if (!connection?.client.connected) return;
        const subscription = connection.client.subscribe(permissionsDestination(this.roomId), message => {
            subscription.unsubscribe();
            if (this.connection === connection) this.receivePermissions(JSON.parse(message.body));
        });
    }

    // --- Connection ---

    private connect() {
        this.disconnect();
        this.setState({status: 'connecting', canDraw: false});
        const connection = getStompConnection();
        if (!connection) return;
        this.connection = connection;
        this.topic = connection.client.subscribe(boardTopic(this.roomId), message => {
            if (this.connection === connection) this.receive(JSON.parse(message.body));
        });
        // The answer also proves that the subscription above is active, so nothing falls
        // between the snapshot and the first live event.
        this.refreshPermissions();
        this.answerTimer = setTimeout(() => this.fail(), ANSWER_TIMEOUT_MS);
    }

    private disconnect() {
        this.stopCurrent();
        // The server finishes our open strokes itself, so the next snapshot has them.
        this.engine.removeLocal();
        this.confirmTimers.forEach(timer => clearTimeout(timer));
        this.confirmTimers.clear();
        this.undoing.clear();
        this.stopWaiting();
        this.loadId++;
        this.revision = null;
        this.queue = [];
        if (this.connection?.client.connected) this.topic?.unsubscribe();
        this.topic = null;
        this.connection = null;
    }

    private fail() {
        this.disconnect();
        this.setState({status: 'unavailable', canDraw: false, canModerate: false});
    }

    private stopWaiting() {
        if (this.answerTimer) clearTimeout(this.answerTimer);
        this.answerTimer = null;
    }

    private receivePermissions({canView, canDraw, canModerate}: BoardPermissions) {
        const first = this.answerTimer !== null;
        this.stopWaiting();
        if (!canView) {
            this.fail();
            return;
        }
        if (!canDraw) this.cancelStroke();
        this.setState({canDraw, canModerate});
        if (first) void this.load();
    }

    private async load() {
        const id = ++this.loadId;
        this.revision = null;
        try {
            const snapshot = await fetchBoard(this.roomId);
            if (id !== this.loadId) return;
            this.engine.load(snapshot.strokes, snapshot.active);
            this.revision = snapshot.revision;
            const queue = this.queue;
            this.queue = [];
            this.setState({status: 'ready'});
            queue.forEach(event => this.receive(event));
        } catch {
            if (id === this.loadId) this.fail();
        }
    }

    private receive(message: DrawingMessage) {
        if (message.type === 'ACCESS') {
            this.refreshPermissions();
            return;
        }
        if (this.revision === null) {
            this.queue.push(message);
            return;
        }
        if (message.revision <= this.revision) return;
        if (message.revision !== this.revision + 1) {
            // Something got lost on the way. A fresh copy is simpler than guessing what.
            this.queue = [message];
            void this.load();
            return;
        }
        this.revision = message.revision;
        this.apply(message);
    }

    private apply(event: DrawingEvent) {
        switch (event.type) {
            case 'STROKE':
                this.engine.addFrame(event.stroke);
                return;
            case 'COMMIT':
                this.engine.commit(event.strokeIds);
                break;
            case 'REMOVE':
                if (this.current && event.strokeIds.includes(this.current.id)) this.stopCurrent();
                this.engine.remove(event.strokeIds);
                event.strokeIds.forEach(id => this.undoing.delete(id));
                break;
            case 'CLEAR':
                this.engine.clear();
                this.undoing.clear();
        }
        this.update();
    }

    // --- Internals ---

    private showCurrent() {
        const stroke = this.current;
        if (stroke) this.engine.setLocal({...stroke, userId: this.userId, username: ''});
    }

    private stopCurrent() {
        if (this.frameTimer) clearInterval(this.frameTimer);
        this.frameTimer = null;
        this.current = null;
    }

    private frameOf({id, tool, color, size}: CurrentStroke) {
        return {roomId: this.roomId, strokeId: id, tool, color, size};
    }

    private sendFrame(phase: 'DRAW' | 'END') {
        const stroke = this.current;
        if (!stroke) return;
        if (!isFreehand(stroke.tool)) {
            if (phase === 'END' || !stroke.sent) this.publish(STROKE_DESTINATION, {...this.frameOf(stroke), points: stroke.points, phase} satisfies StrokeFrame);
            stroke.sent = stroke.points.length;
            return;
        }
        do {
            const points = stroke.points.slice(stroke.sent, stroke.sent + MAX_FRAME_COORDINATES);
            stroke.sent += points.length;
            const last = stroke.sent >= stroke.points.length;
            if (points.length || phase === 'END') {
                this.publish(STROKE_DESTINATION, {...this.frameOf(stroke), points, phase: last ? phase : 'DRAW'} satisfies StrokeFrame);
            }
        } while (stroke.sent < stroke.points.length);
    }

    private publish(destination: string, body: object) {
        const client = this.connection?.client;
        if (client?.connected) client.publish({destination, body: JSON.stringify(body)});
    }

    private update() {
        this.setState({});
    }

    private setState(change: Partial<BoardState>) {
        const next = {
            ...this.state, ...change,
            canUndo: this.engine.lastOwnStroke(this.undoing) !== null,
            isBlank: this.engine.isBlank,
        };
        if ((Object.keys(next) as (keyof BoardState)[]).every(key => next[key] === this.state[key])) return;
        this.state = next;
        this.listeners.forEach(listener => listener());
    }
}
