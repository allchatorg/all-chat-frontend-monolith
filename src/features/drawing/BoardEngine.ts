import {BOARD_HEIGHT, BOARD_WIDTH, isFreehand, type Stroke} from './protocol';

const NAME_TAG_FONT_PX = 12;
const ELLIPSE_SEGMENTS = 48;

/** The line a tool leaves behind, as flat x,y pairs. */
function outline({tool, points}: Stroke): number[] {
    if (isFreehand(tool) || tool === 'LINE') return points;
    const [x0, y0, x1, y1] = points;
    if (tool === 'RECTANGLE') return [x0, y0, x1, y0, x1, y1, x0, y1, x0, y0];
    const result: number[] = [];
    for (let i = 0; i <= ELLIPSE_SEGMENTS; i++) {
        const angle = i / ELLIPSE_SEGMENTS * Math.PI * 2;
        result.push((x0 + x1) / 2 + Math.cos(angle) * (x1 - x0) / 2, (y0 + y1) / 2 + Math.sin(angle) * (y1 - y0) / 2);
    }
    return result;
}

function paint(context: CanvasRenderingContext2D, stroke: Stroke) {
    const {tool, points, size, color} = stroke;
    if (points.length < 2) return;
    context.save();
    context.lineCap = 'round';
    context.lineJoin = 'round';
    context.lineWidth = size;
    context.strokeStyle = color;
    context.fillStyle = color;
    // The paper is the canvas background, so erasing means making pixels transparent again.
    if (tool === 'ERASER') context.globalCompositeOperation = 'destination-out';
    context.beginPath();
    if (points.length === 2) {
        context.arc(points[0], points[1], size / 2, 0, Math.PI * 2);
        context.fill();
    } else if (isFreehand(tool)) {
        context.moveTo(points[0], points[1]);
        // Curve through the midpoints so quick strokes don't show corners.
        for (let i = 2; i < points.length - 2; i += 2) {
            context.quadraticCurveTo(points[i], points[i + 1],
                (points[i] + points[i + 2]) / 2, (points[i + 1] + points[i + 3]) / 2);
        }
        context.lineTo(points[points.length - 2], points[points.length - 1]);
        context.stroke();
    } else if (tool === 'ELLIPSE') {
        const [x0, y0, x1, y1] = points;
        context.ellipse((x0 + x1) / 2, (y0 + y1) / 2, Math.abs(x1 - x0) / 2, Math.abs(y1 - y0) / 2, 0, 0, Math.PI * 2);
        context.stroke();
    } else {
        const line = outline(stroke);
        context.moveTo(line[0], line[1]);
        for (let i = 2; i < line.length; i += 2) context.lineTo(line[i], line[i + 1]);
        context.stroke();
    }
    context.restore();
}

function distanceTo(line: number[], x: number, y: number): number {
    if (line.length === 2) return Math.hypot(x - line[0], y - line[1]);
    let nearest = Infinity;
    for (let i = 0; i + 3 < line.length; i += 2) {
        const dx = line[i + 2] - line[i];
        const dy = line[i + 3] - line[i + 1];
        const length = dx * dx + dy * dy;
        const t = length ? Math.max(0, Math.min(1, ((x - line[i]) * dx + (y - line[i + 1]) * dy) / length)) : 0;
        nearest = Math.min(nearest, Math.hypot(x - line[i] - t * dx, y - line[i + 1] - t * dy));
    }
    return nearest;
}

/**
 * Holds the strokes and paints them. Finished strokes live in an off-screen picture, so a frame only
 * has to copy that and paint the few strokes still being drawn on top.
 */
export class BoardEngine {
    private readonly picture = document.createElement('canvas');
    private canvas: HTMLCanvasElement | null = null;
    private frame: number | null = null;
    /** Finished strokes, oldest first. */
    private strokes = new Map<string, Stroke>();
    /** Strokes in progress as the server knows them, including our own. */
    private active = new Map<string, Stroke>();
    /** Our own strokes as drawn here, shown until the server's version is final. */
    private local = new Map<string, Stroke>();
    private hiddenUserIds: ReadonlySet<number> = new Set();

    constructor(private readonly userId: number) {
        this.picture.width = BOARD_WIDTH;
        this.picture.height = BOARD_HEIGHT;
    }

    attach(canvas: HTMLCanvasElement): () => void {
        canvas.width = BOARD_WIDTH;
        canvas.height = BOARD_HEIGHT;
        this.canvas = canvas;
        this.schedule();
        return () => {
            if (this.canvas === canvas) this.canvas = null;
            if (this.frame !== null) cancelAnimationFrame(this.frame);
            this.frame = null;
        };
    }

    load(strokes: Stroke[], active: Stroke[]) {
        this.strokes = new Map(strokes.map(stroke => [stroke.id, stroke]));
        this.active = new Map(active.map(stroke => [stroke.id, stroke]));
        strokes.forEach(stroke => this.local.delete(stroke.id));
        this.repaint();
    }

    addFrame(frame: Stroke) {
        const stroke = this.active.get(frame.id);
        if (stroke && isFreehand(stroke.tool)) stroke.points.push(...frame.points);
        else this.active.set(frame.id, {...frame, points: [...frame.points]});
        this.schedule();
    }

    commit(strokeIds: string[]) {
        const context = this.picture.getContext('2d');
        for (const id of strokeIds) {
            const stroke = this.active.get(id);
            this.active.delete(id);
            this.local.delete(id);
            if (!stroke) continue;
            this.strokes.set(id, stroke);
            if (context && !this.hiddenUserIds.has(stroke.userId)) paint(context, stroke);
        }
        this.schedule();
    }

    remove(strokeIds: string[]) {
        let finished = false;
        for (const id of strokeIds) {
            finished = this.strokes.delete(id) || finished;
            this.active.delete(id);
            this.local.delete(id);
        }
        if (finished) this.repaint();
        else this.schedule();
    }

    clear() {
        this.strokes.clear();
        this.repaint();
    }

    setLocal(stroke: Stroke) {
        this.local.set(stroke.id, stroke);
        this.schedule();
    }

    hasLocal(strokeId: string) {
        return this.local.has(strokeId);
    }

    removeLocal(strokeId?: string) {
        if (strokeId) this.local.delete(strokeId);
        else this.local.clear();
        this.schedule();
    }

    hideUsers(userIds: number[]) {
        this.hiddenUserIds = new Set(userIds);
        this.repaint();
    }

    get finishedStrokes(): Stroke[] {
        return [...this.strokes.values()];
    }

    get isBlank() {
        return !this.strokes.size;
    }

    /** The newest finished stroke of ours that isn't in the given set. */
    lastOwnStroke(except: ReadonlySet<string>): string | null {
        let last: string | null = null;
        this.strokes.forEach(stroke => { if (stroke.userId === this.userId && !except.has(stroke.id)) last = stroke.id; });
        return last;
    }

    /** The visible stroke at a point, or null for blank paper. */
    strokeAt(x: number, y: number, tolerance: number): Stroke | null {
        for (const stroke of [...this.strokes.values()].reverse()) {
            if (this.hiddenUserIds.has(stroke.userId)) continue;
            const distance = distanceTo(outline(stroke), x, y);
            if (stroke.tool === 'ERASER') {
                if (distance <= stroke.size / 2) return null;
            } else if (distance <= stroke.size / 2 + tolerance) return stroke;
        }
        return null;
    }

    private repaint() {
        const context = this.picture.getContext('2d');
        if (context) {
            context.clearRect(0, 0, BOARD_WIDTH, BOARD_HEIGHT);
            this.strokes.forEach(stroke => { if (!this.hiddenUserIds.has(stroke.userId)) paint(context, stroke); });
        }
        this.schedule();
    }

    private schedule() {
        if (this.frame !== null || !this.canvas) return;
        this.frame = requestAnimationFrame(() => {
            this.frame = null;
            this.render();
        });
    }

    private render() {
        const context = this.canvas?.getContext('2d');
        if (!this.canvas || !context) return;
        context.clearRect(0, 0, BOARD_WIDTH, BOARD_HEIGHT);
        context.drawImage(this.picture, 0, 0);
        const visible = [...this.active.values()].filter(stroke => !this.hiddenUserIds.has(stroke.userId));
        visible.forEach(stroke => { if (!this.local.has(stroke.id)) paint(context, stroke); });
        this.local.forEach(stroke => paint(context, stroke));
        const shown = this.canvas.getBoundingClientRect().width;
        if (shown) visible.forEach(stroke => {
            if (stroke.userId !== this.userId) this.paintNameTag(context, stroke, BOARD_WIDTH / shown);
        });
    }

    private paintNameTag(context: CanvasRenderingContext2D, {username, points, color, tool}: Stroke, scale: number) {
        const padding = 5 * scale;
        const height = (NAME_TAG_FONT_PX + 8) * scale;
        context.save();
        context.font = `600 ${NAME_TAG_FONT_PX * scale}px system-ui, sans-serif`;
        context.textBaseline = 'middle';
        const width = Math.min(context.measureText(username).width, 140 * scale) + padding * 2;
        // Beside the tip of the stroke, but always inside the board.
        const x = Math.max(0, Math.min(BOARD_WIDTH - width, points[points.length - 2] + 10 * scale));
        const y = Math.max(0, Math.min(BOARD_HEIGHT - height, points[points.length - 1] - height - 6 * scale));
        context.fillStyle = 'rgba(15, 23, 42, 0.88)';
        context.beginPath();
        context.roundRect(x, y, width, height, 5 * scale);
        context.fill();
        context.fillStyle = tool === 'ERASER' ? '#ffffff' : color;
        context.fillRect(x, y + height - 2 * scale, width, 2 * scale);
        context.fillStyle = '#ffffff';
        context.fillText(username, x + padding, y + height / 2, width - padding * 2);
        context.restore();
    }
}
