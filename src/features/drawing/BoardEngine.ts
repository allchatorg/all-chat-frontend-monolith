import {type Drawing, Drawings} from './drawings';
import {isFreehand, type Share, type Stroke} from './protocol';
import {boundsOf, gapTo, type Lens, type Line, paintStroke, runsInto, shareOf, touches} from './strokes';
import {
    areaInView, type Bounds, contains, drawnAreas, fitView, homeView, isMostlyIn, overlaps, resizedView, type Size, surfaceOf,
    union, type View,
} from './view';

const NAME_TAG_FONT_PX = 12;
const MAX_PIXEL_RATIO = 2;
const DOT_COLOR = '#d5dbe3';
/** Distance between the dots on the paper, in board units at full size. */
const DOT_SPACING = 40;
const MIN_DOT_SPACING_PX = 22;
/** Repainting everything slower than this would make zooming stutter. */
const SLOW_PAINT_MS = 10;
const SETTLE_MS = 120;
/** From far away a drawing is only a speck. Below this length on screen, nobody has really seen it. */
const MIN_SEEN_PX = 24;

/** Where the picture was painted: canvas pixels per board unit, and where the board's center is, in whole pixels. */
interface Placement {
    scale: number;
    x: number;
    y: number;
}

interface Area {
    x: number;
    y: number;
    width: number;
    height: number;
}

/**
 * Holds the strokes and paints the part of the board that is in view. Finished strokes live in an off-screen
 * picture the size of the screen, so a frame only has to copy that and paint the few strokes still being
 * drawn on top. Moving the board shifts the picture and paints only the edges that came into view.
 */
export class BoardEngine {
    private readonly picture = document.createElement('canvas');
    private painted: Placement | null = null;
    private paintTime = 0;
    private settleTimer: ReturnType<typeof setTimeout> | null = null;
    private canvas: HTMLCanvasElement | null = null;
    private frame: number | null = null;
    private size: Size = {width: 0, height: 0};
    private pixelRatio = 1;
    private currentView: View | null = null;
    /** Whether someone chose this view, so it must not be replaced by a better guess. */
    private viewChosen = false;
    onViewChange: ((view: View) => void) | null = null;
    readonly drawings = new Drawings();
    /** Finished strokes, oldest first. */
    private strokes = new Map<string, Stroke>();
    /** Strokes in progress as the server knows them, including our own. */
    private active = new Map<string, Stroke>();
    /** Our own strokes as drawn here, shown until the server's version is final. */
    private local = new Map<string, Stroke>();
    /** Finished strokes being erased here, out of sight until the server removes them. */
    private erasing = new Set<string>();
    private hiddenUserIds: ReadonlySet<number> = new Set();

    constructor(readonly userId: number) {}

    // --- View ---

    attach(canvas: HTMLCanvasElement): () => void {
        this.canvas = canvas;
        this.schedule();
        return () => {
            if (this.canvas === canvas) this.canvas = null;
            if (this.frame !== null) cancelAnimationFrame(this.frame);
            if (this.settleTimer) clearTimeout(this.settleTimer);
            this.frame = null;
            this.settleTimer = null;
        };
    }

    resize(size: Size) {
        if (!this.canvas || !size.width || !size.height) return;
        this.pixelRatio = Math.min(window.devicePixelRatio || 1, MAX_PIXEL_RATIO);
        const width = Math.round(size.width * this.pixelRatio);
        const height = Math.round(size.height * this.pixelRatio);
        this.currentView = this.currentView && this.size.width ? resizedView(this.currentView, this.size, size) : this.currentView ?? homeView(size);
        this.size = size;
        this.canvas.width = this.picture.width = width;
        this.canvas.height = this.picture.height = height;
        this.painted = null;
        // Resizing blanks the canvas, so don't wait for the next frame.
        this.render();
        this.onViewChange?.(this.currentView);
    }

    get viewSize() {
        return this.size;
    }

    /** Null until the board has a size. */
    get view() {
        return this.currentView;
    }

    moveTo(view: View) {
        this.viewChosen = true;
        this.currentView = view;
        this.schedule();
        this.onViewChange?.(view);
    }

    /** Starts from a view that was seen before, perhaps on a screen of another size. */
    returnTo(view: View, size: Size) {
        this.viewChosen = true;
        this.currentView = view;
        this.size = size;
    }

    /** Brings all drawings into view. When they are too far apart for that, each call goes on to the next ones. */
    showDrawings() {
        const shown = [...this.strokes.values()].filter(stroke => this.isShown(stroke)).map(boundsOf);
        const views = drawnAreas(shown, this.size).map(area => fitView(area, this.size));
        const {x, y, scale} = this.currentView ?? homeView(this.size);
        const current = views.findIndex(view => view.x === x && view.y === y && view.scale === scale);
        this.moveTo(views[(current + 1) % views.length] ?? homeView(this.size));
    }

    /** Drawings can be anywhere, so an empty first view would look like a blank board. */
    findDrawings() {
        if (!this.viewChosen && this.size.width && !this.isBlank && !this.showsDrawings) this.showDrawings();
    }

    /** Whether any finished drawing is in view. */
    private get showsDrawings() {
        const view = this.currentView;
        if (!view) return false;
        const area = areaInView(view, this.size);
        for (const stroke of this.strokes.values()) if (this.isShown(stroke) && overlaps(boundsOf(stroke), area)) return true;
        return false;
    }

    /** The drawings that are big enough on screen, and far enough in view, to count as seen. */
    get drawingsInView(): Drawing[] {
        const view = this.currentView;
        if (!view) return [];
        const screen = areaInView(view, this.size);
        return this.drawings.all.filter(({userId, bounds}) => !this.hiddenUserIds.has(userId)
            && Math.max(bounds.right - bounds.left, bounds.bottom - bounds.top) * view.scale >= MIN_SEEN_PX
            && isMostlyIn(screen, bounds));
    }

    /** The drawing on top at a spot. Between its lines that is hard to tell, so there it is the smallest one around. */
    drawingAt(x: number, y: number, tolerance: number): Drawing | undefined {
        const stroke = this.strokeAt(x, y, tolerance);
        if (stroke) return this.drawings.get(stroke.drawingId);
        return this.drawings.all
            .filter(({userId, bounds}) => !this.hiddenUserIds.has(userId) && contains(bounds, x, y))
            .sort((a, b) => surfaceOf(a.bounds) - surfaceOf(b.bounds))[0];
    }

    // --- Strokes ---

    load(strokes: Stroke[], active: Stroke[], viewCounts: Record<string, number>) {
        this.strokes = new Map(strokes.map(stroke => [stroke.id, stroke]));
        this.drawings.load(strokes, viewCounts);
        this.active = new Map(active.map(stroke => [stroke.id, stroke]));
        this.erasing.clear();
        strokes.forEach(stroke => this.local.delete(stroke.id));
        this.repaint();
    }

    addFrame(frame: Stroke) {
        const stroke = this.active.get(frame.id);
        if (stroke && isFreehand(stroke.tool)) stroke.points.push(...frame.points);
        else this.active.set(frame.id, {...frame, points: [...frame.points]});
        this.schedule();
    }

    commit(strokeIds: string[], drawingId: string, joined: string[]) {
        for (const id of strokeIds) {
            const stroke = this.active.get(id);
            this.active.delete(id);
            this.local.delete(id);
            if (!stroke) continue;
            this.strokes.set(id, stroke);
            this.drawings.add(stroke, drawingId, joined);
            if (this.painted && this.isShown(stroke)) this.onPicture(this.painted, (context, lens) => paintStroke(context, stroke, lens));
        }
        this.schedule();
    }

    remove(strokeIds: string[]) {
        const finished: Stroke[] = [];
        const shown: Stroke[] = [];
        for (const id of strokeIds) {
            const stroke = this.strokes.get(id);
            if (stroke) finished.push(stroke);
            if (stroke && this.isShown(stroke)) shown.push(stroke);
            this.strokes.delete(id);
            this.erasing.delete(id);
            this.active.delete(id);
            this.local.delete(id);
        }
        this.drawings.remove(finished);
        this.repaintAround(shown);
    }

    clear() {
        this.strokes.clear();
        this.drawings.clear();
        this.erasing.clear();
        this.repaint();
    }

    has(strokeId: string) {
        return this.strokes.has(strokeId) && !this.erasing.has(strokeId);
    }

    /** Takes strokes out of sight until they are removed, or loaded again because that didn't work. */
    erase(strokeIds: string[]) {
        const shown = strokeIds.map(id => this.strokes.get(id)).filter(stroke => stroke !== undefined);
        strokeIds.forEach(id => {
            this.erasing.add(id);
            this.local.delete(id);
        });
        this.repaintAround(shown);
    }

    isErasing(strokeId: string) {
        return this.erasing.has(strokeId);
    }

    setLocal(stroke: Stroke) {
        this.local.set(stroke.id, stroke);
        this.schedule();
    }

    hasLocal(strokeId: string) {
        return this.local.has(strokeId);
    }

    /** How much of our stroke the server didn't take. */
    refusedPart(strokeId: string): 'none' | 'some' | 'all' {
        const drawn = this.local.get(strokeId);
        if (!drawn) return 'none';
        const {tool, points} = drawn;
        // A shape that was clicked but never dragged is nothing to begin with.
        if (!isFreehand(tool) && points[0] === points[2] && points[1] === points[3]) return 'none';
        const taken = this.active.get(strokeId);
        if (!taken) return 'all';
        return points.some((value, i) => value !== taken.points[i]) ? 'some' : 'none';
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
        for (const id of this.strokes.keys()) if (!this.erasing.has(id)) return false;
        return true;
    }

    /** What we have on the board, including strokes the server hasn't confirmed yet. */
    get ownShare(): Share {
        const total = {strokes: 0, coordinates: 0, paint: 0};
        const add = (stroke: Stroke) => {
            if (stroke.userId !== this.userId || this.erasing.has(stroke.id)) return;
            const share = shareOf(stroke);
            total.strokes += share.strokes;
            total.coordinates += share.coordinates;
            total.paint += share.paint;
        };
        this.strokes.forEach(add);
        this.local.forEach(add);
        return total;
    }

    /** Our newest finished stroke. */
    get lastOwnStroke(): Stroke | null {
        let last: Stroke | null = null;
        this.strokes.forEach(stroke => { if (stroke.userId === this.userId && !this.erasing.has(stroke.id)) last = stroke; });
        return last;
    }

    /** The visible finished stroke that someone points at: the closest one, or the topmost of those right there. */
    strokeAt(x: number, y: number, tolerance: number): Stroke | undefined {
        let closest: Stroke | undefined;
        let smallestGap = Infinity;
        for (const stroke of this.strokesAt(x, y, tolerance)) {
            const gap = gapTo(stroke, x, y);
            if (gap < smallestGap) [closest, smallestGap] = [stroke, gap];
        }
        return closest;
    }

    /** The visible finished strokes at a spot, topmost first. */
    strokesAt(x: number, y: number, tolerance: number): Stroke[] {
        const found: Stroke[] = [];
        this.strokes.forEach(stroke => { if (touches(stroke, x, y, tolerance) && this.isShown(stroke)) found.push(stroke); });
        return found.reverse();
    }

    /** A stroke by someone else that this line would touch, whether we can see it or not. */
    obstacleTo(line: Line): Stroke | undefined {
        const area = boundsOf(line);
        // The edges leave some room, because lines keep a little distance.
        const near = {left: area.left - 2, top: area.top - 2, right: area.right + 2, bottom: area.bottom + 2};
        for (const stroke of this.strokes.values()) {
            if (stroke.userId !== this.userId && !this.erasing.has(stroke.id) && overlaps(boundsOf(stroke), near) && runsInto(line, stroke)) return stroke;
        }
        for (const stroke of this.active.values()) if (stroke.userId !== this.userId && runsInto(line, stroke)) return stroke;
        return undefined;
    }

    hides(userId: number) {
        return this.hiddenUserIds.has(userId);
    }

    private isShown(stroke: Stroke) {
        return !this.hiddenUserIds.has(stroke.userId) && !this.erasing.has(stroke.id);
    }

    // --- Painting ---

    private get placement(): Placement | null {
        const view = this.currentView;
        if (!view) return null;
        const scale = view.scale * this.pixelRatio;
        return {scale, x: Math.round(-view.x * scale), y: Math.round(-view.y * scale)};
    }

    private repaint() {
        this.painted = null;
        this.schedule();
    }

    private repaintAround(strokes: Stroke[]) {
        const at = this.painted;
        const area = union(strokes.map(boundsOf));
        if (at && area) {
            const x = Math.floor(area.left * at.scale + at.x) - 2;
            const y = Math.floor(area.top * at.scale + at.y) - 2;
            this.paintArea(at, {x, y, width: Math.ceil(area.right * at.scale + at.x) + 2 - x, height: Math.ceil(area.bottom * at.scale + at.y) + 2 - y});
        }
        this.schedule();
    }

    private onPicture(at: Placement, paint: (context: CanvasRenderingContext2D, lens: Lens) => void, area?: Area) {
        const context = this.picture.getContext('2d');
        if (!context) return;
        context.save();
        if (area) {
            context.beginPath();
            context.rect(area.x, area.y, area.width, area.height);
            context.clip();
            context.clearRect(area.x, area.y, area.width, area.height);
        }
        paint(context, this.toBoard(context, at));
        context.restore();
    }

    /** From here on the context works in board units. */
    private toBoard(context: CanvasRenderingContext2D, {scale, x, y}: Placement): Lens {
        const lens = {scale, x: Math.round(-x / scale), y: Math.round(-y / scale)};
        context.setTransform(scale, 0, 0, scale, x + lens.x * scale, y + lens.y * scale);
        return lens;
    }

    /** Paints nothing but one drawing on another canvas, exactly where it is on this one. */
    paintDrawing(canvas: HTMLCanvasElement, drawingId: string) {
        const at = this.placement;
        const context = canvas.getContext('2d');
        if (!at || !context) return;
        // This also wipes it.
        canvas.width = this.picture.width;
        canvas.height = this.picture.height;
        const lens = this.toBoard(context, at);
        const area = areaInView(this.currentView!, this.size);
        this.strokes.forEach(stroke => {
            if (stroke.drawingId === drawingId && this.isShown(stroke) && overlaps(boundsOf(stroke), area)) paintStroke(context, stroke, lens, area);
        });
    }

    /** Paints one part of the picture anew. */
    private paintArea(at: Placement, wanted: Area) {
        const x = Math.max(0, wanted.x);
        const y = Math.max(0, wanted.y);
        const area = {x, y, width: Math.min(this.picture.width, wanted.x + wanted.width) - x, height: Math.min(this.picture.height, wanted.y + wanted.height) - y};
        if (area.width <= 0 || area.height <= 0) return;
        const bounds = {
            left: (area.x - at.x - 1) / at.scale, top: (area.y - at.y - 1) / at.scale,
            right: (area.x + area.width - at.x + 1) / at.scale, bottom: (area.y + area.height - at.y + 1) / at.scale,
        };
        this.onPicture(at, (context, lens) => this.strokes.forEach(stroke => {
            if (overlaps(boundsOf(stroke), bounds) && this.isShown(stroke)) paintStroke(context, stroke, lens, bounds);
        }), area);
    }

    /** Brings the picture up to date. False when that is put off, and the old picture has to be stretched meanwhile. */
    private updatePicture(at: Placement): boolean {
        const before = this.painted;
        const {width, height} = this.picture;
        if (before && before.scale === at.scale) {
            const dx = at.x - before.x;
            const dy = at.y - before.y;
            if (!dx && !dy) return true;
            if (Math.abs(dx) < width && Math.abs(dy) < height) {
                const context = this.picture.getContext('2d')!;
                context.save();
                context.globalCompositeOperation = 'copy';
                context.drawImage(this.picture, dx, dy);
                context.restore();
                this.painted = at;
                if (dx) this.paintArea(at, {x: dx > 0 ? 0 : width + dx, y: 0, width: Math.abs(dx), height});
                if (dy) this.paintArea(at, {x: 0, y: dy > 0 ? 0 : height + dy, width, height: Math.abs(dy)});
                return true;
            }
        } else if (before && this.paintTime > SLOW_PAINT_MS) {
            if (this.settleTimer) clearTimeout(this.settleTimer);
            this.settleTimer = setTimeout(() => {
                this.settleTimer = null;
                this.repaint();
            }, SETTLE_MS);
            return false;
        }
        const start = performance.now();
        this.paintArea(at, {x: 0, y: 0, width, height});
        this.painted = at;
        this.paintTime = performance.now() - start;
        return true;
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
        const at = this.placement;
        if (!this.canvas || !context || !at) return;
        const {width, height} = this.canvas;
        const ready = this.updatePicture(at);

        context.setTransform(1, 0, 0, 1, 0, 0);
        this.paintPaper(context, at);
        if (ready) {
            context.drawImage(this.picture, 0, 0);
        } else {
            const old = this.painted!;
            const ratio = at.scale / old.scale;
            context.drawImage(this.picture, at.x - old.x * ratio, at.y - old.y * ratio, width * ratio, height * ratio);
        }

        const visible = [...this.active.values()].filter(stroke => this.isShown(stroke));
        context.save();
        const lens = this.toBoard(context, at);
        visible.forEach(stroke => { if (!this.local.has(stroke.id)) paintStroke(context, stroke, lens); });
        this.local.forEach(stroke => paintStroke(context, stroke, lens));
        context.restore();
        visible.forEach(stroke => { if (stroke.userId !== this.userId) this.paintNameTag(context, stroke, at); });
    }

    /** White, with dots that show how the board moves even where nothing is drawn. */
    private paintPaper(context: CanvasRenderingContext2D, {scale, x, y}: Placement) {
        const {width, height} = context.canvas;
        context.fillStyle = '#ffffff';
        context.fillRect(0, 0, width, height);

        let spacing = DOT_SPACING * scale;
        while (spacing < MIN_DOT_SPACING_PX * this.pixelRatio) spacing *= 2;
        const dot = Math.max(1, Math.round(1.5 * this.pixelRatio));
        context.fillStyle = DOT_COLOR;
        context.beginPath();
        for (let column = Math.ceil(-x / spacing); x + column * spacing < width; column++) {
            for (let row = Math.ceil(-y / spacing); y + row * spacing < height; row++) {
                context.rect(Math.round(x + column * spacing), Math.round(y + row * spacing), dot, dot);
            }
        }
        context.fill();
    }

    private paintNameTag(context: CanvasRenderingContext2D, {username, points, color}: Stroke, at: Placement) {
        const ratio = this.pixelRatio;
        const {width: right, height: bottom} = context.canvas;
        const padding = 5 * ratio;
        const height = (NAME_TAG_FONT_PX + 8) * ratio;
        context.save();
        context.font = `600 ${NAME_TAG_FONT_PX * ratio}px system-ui, sans-serif`;
        context.textBaseline = 'middle';
        const width = Math.min(context.measureText(username).width, 140 * ratio) + padding * 2;
        // Beside the tip of the stroke. For someone drawing out of view, at the edge in their direction.
        const x = Math.max(0, Math.min(right - width, points[points.length - 2] * at.scale + at.x + 10 * ratio));
        const y = Math.max(0, Math.min(bottom - height, points[points.length - 1] * at.scale + at.y - height - 6 * ratio));
        context.fillStyle = 'rgba(15, 23, 42, 0.88)';
        context.beginPath();
        context.roundRect(x, y, width, height, 5 * ratio);
        context.fill();
        context.fillStyle = color;
        context.fillRect(x, y + height - 2 * ratio, width, 2 * ratio);
        context.fillStyle = '#ffffff';
        context.fillText(username, x + padding, y + height / 2, width - padding * 2);
        context.restore();
    }
}
