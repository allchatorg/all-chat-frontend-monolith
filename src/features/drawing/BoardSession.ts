import type {StompSubscription} from '@stomp/stompjs';
import {getStompConnection, type StompConnection, subscribeStompConnection} from '@/lib/stompConnection';
import {BoardEngine} from './BoardEngine';
import {
    type BoardPermissions,
    boardTopic,
    type DrawingEvent,
    type DrawingMessage,
    type DrawingTool,
    ERASE_DESTINATION,
    fetchBoard,
    isFreehand,
    MAX_DRAWINGS_PER_REQUEST,
    MAX_FRAME_COORDINATES,
    MAX_SHARE,
    MAX_STROKE_COORDINATES,
    MAX_STROKES_PER_REQUEST,
    permissionsDestination,
    RESTORE_DESTINATION,
    type Share,
    type Stroke,
    STROKE_DESTINATION,
    STROKE_LIMITS,
    type StrokeFrame,
    type StrokesRequest,
    VIEWED_DESTINATION,
    type ViewedRequest,
} from './protocol';
import {type Line, shareOf} from './strokes';
import type {Size, View} from './view';

const FRAME_INTERVAL_MS = 80;
const ANSWER_TIMEOUT_MS = 10_000;
const CONFIRM_TIMEOUT_MS = 6_000;
const RESTORE_TIMEOUT_MS = 3_000;
/** Movements smaller than this many pixels on screen don't add a point. */
const MIN_DISTANCE_PX = 1.5;
/** Fast mice report far more often than a line needs. */
const MIN_POINT_INTERVAL_MS = 7;
/** Undo reaches back this far for erased strokes; for drawn ones there is no limit. */
const MAX_HISTORY = 200;
/** A drawing counts as seen after being on screen this long. */
const SEEN_AFTER_MS = 1_000;

const SHARE_USED_UP = "You've used up your space on this board. Erase some of your drawings to draw more.";
const TOO_FAST = "You're drawing very fast. Please wait a moment.";
const NOT_YOURS = 'You can only erase your own drawings.';
const OCCUPIED = "You can't draw over someone else's drawing.";
const OCCUPIED_UNSEEN = "There's a drawing here by someone you blocked, and you can't draw over it.";
const NOT_RESTORED = "Not everything could be brought back. Someone may have drawn there in the meantime.";

export interface BoardState {
    status: 'connecting' | 'ready' | 'unavailable';
    canDraw: boolean;
    canModerate: boolean;
    canUndo: boolean;
    isBlank: boolean;
    /** Whether our next stroke starts a new drawing, even on top of an earlier one. */
    newDrawing: boolean;
}

export type Tool = DrawingTool | 'HAND' | 'ERASER' | 'INSPECT';

export const isDrawingTool = (tool: Tool): tool is DrawingTool => tool !== 'HAND' && tool !== 'ERASER' && tool !== 'INSPECT';

export interface Pen {
    tool: Tool;
    color: string;
    size: number;
}

interface Ink extends Pen {
    tool: DrawingTool;
}

interface CurrentStroke extends Ink {
    id: string;
    points: number[];
    /** How many of the coordinates have been sent. */
    sent: number;
    /** What we had on the board before this stroke. */
    before: Share;
    paint: number;
    pointAt: number;
    /** The latest position, while it came too soon after the last point to become one. */
    skipped: [number, number] | null;
    /** Why it can't go where the person is pointing now. */
    refusal: string | null;
    newDrawing: boolean;
}

type Action = {drawn: string; newDrawing: boolean} | {erased: string[]};

const INITIAL_STATE: BoardState = {
    status: 'connecting', canDraw: false, canModerate: false, canUndo: false, isBlank: true, newDrawing: false,
};

/** The board that was closed last. Reopening it starts from this picture instead of blank paper. */
let lastClosed: {roomId: number; userId: number; strokes: Stroke[]; canModerate: boolean; view: View; size: Size} | null = null;
/** When we started our latest strokes, on any board. */
let strokeTimes: number[] = [];

const isUsedUp = (share: Share) =>
    share.strokes >= MAX_SHARE.strokes || share.coordinates >= MAX_SHARE.coordinates || share.paint >= MAX_SHARE.paint;

const newStrokeId = () => Array.from(crypto.getRandomValues(new Uint8Array(12)), byte => byte.toString(16).padStart(2, '0')).join('');

/** Keeps one room's board in step with the server and sends what is drawn here. */
export class BoardSession {
    readonly engine: BoardEngine;
    /** Tells the person why something they did had no effect. */
    onNotice: ((message: string) => void) | null = null;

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
    private current: CurrentStroke | null = null;
    private history: Action[] = [];
    /** Everything erased since the eraser was put down; null while it isn't in use. */
    private erased: string[] | null = null;
    private touchedOthers = false;
    private eraseQueue: string[] = [];
    /** Erased strokes we asked to have back. */
    private restoring = new Set<string>();
    private eraseTimer: ReturnType<typeof setTimeout> | null = null;
    private viewTimer: ReturnType<typeof setInterval> | null = null;
    /** Drawings that were on screen at the last check and still have to be reported. */
    private inView = new Set<string>();
    /** Drawings we have reported as seen over this connection. The server counts everyone once. */
    private reported = new Set<string>();

    constructor(private readonly roomId: number, private readonly userId: number) {
        this.engine = new BoardEngine(userId);
        if (lastClosed?.roomId === roomId && lastClosed.userId === userId) {
            this.engine.load(lastClosed.strokes, [], {});
            this.engine.returnTo(lastClosed.view, lastClosed.size);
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
        this.viewTimer = setInterval(() => this.reportViews(), SEEN_AFTER_MS);
        this.connect();
    }

    close() {
        this.endStroke();
        this.endErasing();
        this.stopWatchingConnection?.();
        this.stopWatchingConnection = null;
        if (this.viewTimer) clearInterval(this.viewTimer);
        this.viewTimer = null;
        const {view, viewSize} = this.engine;
        if (this.state.status === 'ready' && view) {
            lastClosed = {
                roomId: this.roomId, userId: this.userId,
                strokes: this.engine.finishedStrokes, canModerate: this.state.canModerate, view, size: viewSize,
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

    /** Returns what to tell the person when they can't draw there. */
    startStroke({tool, color, size}: Ink, x: number, y: number): string | null {
        if (this.state.status !== 'ready' || !this.state.canDraw || !this.connection) return null;
        this.endStroke();
        const before = this.engine.ownShare;
        const points = isFreehand(tool) ? [x, y] : [x, y, x, y];
        const refusal = isUsedUp(before) ? SHARE_USED_UP : this.isTooFast() ? TOO_FAST
            // An ellipse doesn't come near the corner that it is dragged from.
            : tool === 'ELLIPSE' ? null : this.refusalOf({tool, size, points});
        if (refusal) return refusal;
        strokeTimes.push(Date.now());
        this.current = {
            tool, color, size, id: newStrokeId(), points,
            sent: 0, before, paint: size * size, pointAt: 0, skipped: null, refusal: null,
            newDrawing: this.state.newDrawing,
        };
        this.showCurrent();
        this.frameTimer = setInterval(() => this.sendFrame('DRAW'), FRAME_INTERVAL_MS);
        return null;
    }

    /** Time is that of the pointer event, in milliseconds. */
    moveStroke(x: number, y: number, time: number) {
        const stroke = this.current;
        if (!stroke) return;
        const {points, tool, color, size, before} = stroke;
        if (!isFreehand(tool)) {
            const [startX, startY] = points;
            const next = {tool, size, points: [startX, startY, x, y]};
            // It stays as it last fitted, until the person points somewhere it fits again.
            stroke.refusal = before.paint + shareOf(next).paint >= MAX_SHARE.paint ? SHARE_USED_UP : this.refusalOf(next);
            if (stroke.refusal) return;
            points[2] = x;
            points[3] = y;
            stroke.sent = 0;
        } else {
            const distance = Math.hypot(x - points[points.length - 2], y - points[points.length - 1]);
            if (distance < Math.max(1, MIN_DISTANCE_PX / (this.engine.view?.scale ?? 1))) return;
            if (time - stroke.pointAt < MIN_POINT_INTERVAL_MS) {
                stroke.skipped = [x, y];
                return;
            }
            const paint = stroke.paint + distance * size;
            if (isUsedUp({strokes: 0, coordinates: before.coordinates + points.length, paint: before.paint + paint})) {
                stroke.skipped = null;
                stroke.refusal = SHARE_USED_UP;
                this.endStroke();
                return;
            }
            this.extend(stroke, x, y);
            stroke.paint = paint;
            stroke.pointAt = time;
            stroke.skipped = null;
            if (stroke.refusal) {
                this.showCurrent();
                this.endStroke();
                return;
            }
            if (points.length >= MAX_STROKE_COORDINATES) {
                // Carry on from the same spot, so a very long stroke never just stops.
                const refusal = this.startStroke({tool, color, size}, x, y);
                if (refusal) this.onNotice?.(refusal);
                return;
            }
        }
        this.showCurrent();
    }

    endStroke() {
        const stroke = this.current;
        if (!stroke) return;
        if (stroke.skipped) {
            this.extend(stroke, ...stroke.skipped);
            this.showCurrent();
        }
        this.sendFrame('END');
        this.settleCurrent(stroke);
        if (stroke.refusal) this.onNotice?.(stroke.refusal);
        const {newDrawing} = stroke;
        this.confirmTimers.set(stroke.id, setTimeout(() => {
            this.confirmTimers.delete(stroke.id);
            if (!this.engine.hasLocal(stroke.id)) return;
            this.engine.removeLocal(stroke.id);
            if (newDrawing) this.setState({newDrawing: true});
            this.onNotice?.("Your last stroke didn't go through. Please try again in a moment.");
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

    /** From here on the stroke is something to undo. */
    private settleCurrent({id, tool, points: [startX, startY, endX, endY], newDrawing}: CurrentStroke) {
        this.stopCurrent();
        // The server ignores a shape that was clicked but never dragged, so the new drawing hasn't started.
        if (newDrawing && (isFreehand(tool) || startX !== endX || startY !== endY)) this.setState({newDrawing: false});
        this.remember({drawn: id, newDrawing});
    }

    /** Continues a brush stroke to a spot, or as far as it gets before it runs into someone else's. */
    private extend(stroke: CurrentStroke, x: number, y: number) {
        const {tool, size, points} = stroke;
        const [fromX, fromY] = points.slice(-2);
        stroke.refusal = this.refusalOf({tool, size, points: [fromX, fromY, x, y]});
        if (!stroke.refusal) {
            points.push(x, y);
            return;
        }
        // A quick movement can be long, and stopping where it began would leave a wide gap.
        let free = 0;
        let blocked = 1;
        let closest: number[] = [];
        for (let step = 0; step < 10; step++) {
            const part = (free + blocked) / 2;
            const spot = [Math.round(fromX + (x - fromX) * part), Math.round(fromY + (y - fromY) * part)];
            if (this.engine.obstacleTo({tool, size, points: [fromX, fromY, ...spot]})) {
                blocked = part;
            } else {
                free = part;
                closest = spot;
            }
        }
        points.push(...closest);
    }

    private refusalOf(line: Line): string | null {
        const obstacle = this.engine.obstacleTo(line);
        if (!obstacle) return null;
        return this.engine.hides(obstacle.userId) ? OCCUPIED_UNSEEN : OCCUPIED;
    }

    /** Our strokes add to our own drawing nearby, unless we ask for a new one. */
    setNewDrawing(newDrawing: boolean) {
        this.setState({newDrawing});
    }

    private isTooFast() {
        const now = Date.now();
        strokeTimes = strokeTimes.filter(time => now - time < STROKE_LIMITS[STROKE_LIMITS.length - 1].milliseconds);
        return STROKE_LIMITS.some(({milliseconds, strokes}) =>
            strokeTimes.length >= strokes && now - strokeTimes[strokeTimes.length - strokes] < milliseconds);
    }

    // --- Erasing. Whole strokes, and only our own unless we are staff. ---

    /** Erases what lies between two spots, up to this far from the line between them. */
    eraseAlong(x0: number, y0: number, x1: number, y1: number, radius: number) {
        if (this.state.status !== 'ready' || !this.state.canDraw) return;
        this.erased ??= [];
        const steps = Math.min(100, Math.max(1, Math.ceil(Math.hypot(x1 - x0, y1 - y0) / radius)));
        for (let step = 0; step <= steps; step++) {
            const touched = this.engine.strokesAt(x0 + (x1 - x0) * step / steps, y0 + (y1 - y0) * step / steps, radius);
            const ours = touched.filter(stroke => this.state.canModerate || stroke.userId === this.userId).map(stroke => stroke.id);
            if (ours.length < touched.length) this.touchedOthers = true;
            if (!ours.length) continue;
            this.erased.push(...ours);
            this.erase(ours);
        }
    }

    endErasing() {
        const {erased, touchedOthers} = this;
        this.erased = null;
        this.touchedOthers = false;
        if (!erased) return;
        this.sendErased();
        if (erased.length) this.remember({erased});
        else if (touchedOthers) this.onNotice?.(NOT_YOURS);
    }

    private erase(strokeIds: string[]) {
        this.engine.erase(strokeIds);
        this.eraseQueue.push(...strokeIds);
        this.eraseTimer ??= setTimeout(() => this.sendErased(), FRAME_INTERVAL_MS);
        this.update();
    }

    private sendErased() {
        if (this.eraseTimer) clearTimeout(this.eraseTimer);
        this.eraseTimer = null;
        const strokeIds = this.eraseQueue;
        if (!strokeIds.length) return;
        this.eraseQueue = [];
        this.publishStrokes(ERASE_DESTINATION, strokeIds);
        const key = `erase:${strokeIds[0]}`;
        this.confirmTimers.set(key, setTimeout(() => {
            this.confirmTimers.delete(key);
            if (strokeIds.some(id => this.engine.isErasing(id))) void this.load();
        }, CONFIRM_TIMEOUT_MS));
    }

    // --- Undo ---

    /** Takes back what we did last. When that is used up, it goes on with our older strokes. */
    undo() {
        if (!this.state.canDraw) return;
        for (let action = this.history.pop(); action; action = this.history.pop()) {
            if ('erased' in action) {
                this.sendErased();
                this.restore(action.erased);
                this.update();
                return;
            }
            if (this.engine.has(action.drawn) || this.engine.hasLocal(action.drawn)) {
                this.erase([action.drawn]);
                // Its first stroke is gone, so the new drawing still has to be started.
                if (action.newDrawing) this.setState({newDrawing: true});
                return;
            }
        }
        const last = this.engine.lastOwnStroke;
        if (last) this.erase([last.id]);
    }

    private restore(strokeIds: string[]) {
        this.publishStrokes(RESTORE_DESTINATION, strokeIds);
        strokeIds.forEach(id => this.restoring.add(id));
        const key = `restore:${strokeIds[0]}`;
        this.confirmTimers.set(key, setTimeout(() => {
            this.confirmTimers.delete(key);
            // Reloading the board can also have brought them back.
            if (strokeIds.filter(id => this.restoring.delete(id)).some(id => !this.engine.has(id))) this.onNotice?.(NOT_RESTORED);
        }, RESTORE_TIMEOUT_MS));
    }

    private remember(action: Action) {
        this.history.push(action);
        if (this.history.length > MAX_HISTORY) this.history.shift();
        this.update();
    }

    private get canUndo() {
        return this.engine.lastOwnStroke !== null
            || this.history.some(action => 'erased' in action || this.engine.hasLocal(action.drawn));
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

    // --- Views ---

    /** Reports the drawings by others that are on screen now and were already a check ago. */
    private reportViews() {
        const isLooking = this.state.status === 'ready' && document.visibilityState === 'visible';
        const inView = !isLooking ? [] : this.engine.drawingsInView
            .filter(({id, userId}) => userId !== this.userId && !this.reported.has(id)).map(({id}) => id);
        // One request at a time. If there are more, the others are still there at the next check.
        const drawingIds = inView.filter(id => this.inView.has(id)).slice(0, MAX_DRAWINGS_PER_REQUEST);
        this.inView = new Set(inView);
        if (!drawingIds.length) return;
        this.publish(VIEWED_DESTINATION, {roomId: this.roomId, drawingIds} satisfies ViewedRequest);
        drawingIds.forEach(id => this.reported.add(id));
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
        // What we erased can only be brought back over the connection that erased it.
        this.history = [];
        this.erased = null;
        this.eraseQueue = [];
        if (this.eraseTimer) clearTimeout(this.eraseTimer);
        this.eraseTimer = null;
        this.restoring.clear();
        this.inView.clear();
        this.reported.clear();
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
        if (!canDraw) {
            this.cancelStroke();
            this.endErasing();
        }
        this.setState({canDraw, canModerate});
        if (first) void this.load();
    }

    private async load() {
        const id = ++this.loadId;
        this.revision = null;
        try {
            const snapshot = await fetchBoard(this.roomId);
            if (id !== this.loadId) return;
            this.engine.load(snapshot.strokes, snapshot.active, snapshot.viewCounts);
            this.revision = snapshot.revision;
            const queue = this.queue;
            this.queue = [];
            this.setState({status: 'ready'});
            queue.forEach(event => this.receive(event));
            this.engine.findDrawings();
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
            case 'COMMIT': {
                // Someone else's line got there first, and we didn't know yet.
                const refused = event.strokeIds.some(id => this.engine.refusedPart(id) !== 'none');
                this.engine.commit(event.strokeIds, event.drawingId, event.joined);
                event.strokeIds.forEach(id => this.restoring.delete(id));
                if (this.current && event.strokeIds.includes(this.current.id)) this.settleCurrent(this.current);
                if (refused) this.onNotice?.(OCCUPIED);
                break;
            }
            case 'VIEWS':
                this.engine.drawings.setViewCounts(event.viewCounts);
                return;
            case 'REMOVE':
                if (this.current && event.strokeIds.includes(this.current.id)) this.stopCurrent();
                event.strokeIds.filter(id => this.engine.refusedPart(id) === 'all').forEach(id => {
                    this.onNotice?.(OCCUPIED);
                    // The new drawing still has to be started.
                    if (this.history.some(action => 'drawn' in action && action.drawn === id && action.newDrawing)) this.setState({newDrawing: true});
                });
                this.engine.remove(event.strokeIds);
                break;
            case 'CLEAR':
                this.engine.clear();
                this.history = [];
        }
        this.update();
    }

    // --- Internals ---

    private showCurrent() {
        if (!this.current) return;
        const {id, tool, color, size, points} = this.current;
        this.engine.setLocal({id, tool, color, size, points, userId: this.userId, username: ''});
    }

    private stopCurrent() {
        if (this.frameTimer) clearInterval(this.frameTimer);
        this.frameTimer = null;
        this.current = null;
    }

    private frameOf({id, tool, color, size, newDrawing}: CurrentStroke) {
        return {roomId: this.roomId, strokeId: id, tool, color, size, newDrawing};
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

    private publishStrokes(destination: string, strokeIds: string[]) {
        for (let i = 0; i < strokeIds.length; i += MAX_STROKES_PER_REQUEST) {
            this.publish(destination, {roomId: this.roomId, strokeIds: strokeIds.slice(i, i + MAX_STROKES_PER_REQUEST)} satisfies StrokesRequest);
        }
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
            canUndo: this.canUndo,
            isBlank: this.engine.isBlank,
        };
        if ((Object.keys(next) as (keyof BoardState)[]).every(key => next[key] === this.state[key])) return;
        this.state = next;
        this.listeners.forEach(listener => listener());
    }
}
