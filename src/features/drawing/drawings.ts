import type {Stroke} from './protocol';
import {boundsOf} from './strokes';
import {type Bounds, union} from './view';

/** One person's strokes that belong together. The server decides which ones do. */
export interface Drawing {
    readonly id: string;
    readonly userId: number;
    readonly username: string;
    readonly bounds: Bounds;
    /** How many other people have seen it. */
    readonly viewCount: number;
}

interface Entry {
    /** Replaced whenever something about it changes, never modified. */
    drawing: Drawing;
    strokes: Set<Stroke>;
}

/** The drawings that the finished strokes of a board make up. */
export class Drawings {
    private entries = new Map<string, Entry>();
    private readonly listeners = new Set<() => void>();

    subscribe = (listener: () => void) => {
        this.listeners.add(listener);
        return () => { this.listeners.delete(listener); };
    };

    get(id: string | undefined): Drawing | undefined {
        return id === undefined ? undefined : this.entries.get(id)?.drawing;
    }

    get all(): Drawing[] {
        return Array.from(this.entries.values(), entry => entry.drawing);
    }

    load(strokes: Stroke[], viewCounts: Record<string, number>) {
        const members = new Map<string, Set<Stroke>>();
        for (const stroke of strokes) {
            if (!stroke.drawingId) continue;
            const known = members.get(stroke.drawingId);
            if (known) known.add(stroke);
            else members.set(stroke.drawingId, new Set([stroke]));
        }
        this.entries = new Map();
        members.forEach((group, id) => this.put(id, group, viewCounts[id] ?? 0));
        this.changed();
    }

    /** Adds a finished stroke. The joined drawings are part of the same drawing from now on. */
    add(stroke: Stroke, drawingId: string, joined: string[]) {
        const parts = [drawingId, ...joined].flatMap(id => this.entries.get(id) ?? []);
        const strokes = this.entries.get(drawingId)?.strokes ?? new Set();
        joined.forEach(id => {
            this.entries.get(id)?.strokes.forEach(moved => {
                moved.drawingId = drawingId;
                strokes.add(moved);
            });
            this.entries.delete(id);
        });
        stroke.drawingId = drawingId;
        strokes.add(stroke);
        this.entries.set(drawingId, {
            strokes,
            drawing: {
                id: drawingId, userId: stroke.userId, username: stroke.username,
                bounds: union([boundsOf(stroke), ...parts.map(part => part.drawing.bounds)])!,
                // For joined drawings the exact number follows from the server.
                viewCount: Math.max(0, ...parts.map(part => part.drawing.viewCount)),
            },
        });
        this.changed();
    }

    remove(strokes: Stroke[]) {
        const touched = new Set<string>();
        for (const stroke of strokes) {
            if (stroke.drawingId && this.entries.get(stroke.drawingId)?.strokes.delete(stroke)) touched.add(stroke.drawingId);
        }
        touched.forEach(id => {
            const {strokes: left, drawing} = this.entries.get(id)!;
            if (left.size) this.put(id, left, drawing.viewCount);
            else this.entries.delete(id);
        });
        if (touched.size) this.changed();
    }

    clear() {
        this.entries.clear();
        this.changed();
    }

    setViewCounts(viewCounts: Record<string, number>) {
        for (const [id, viewCount] of Object.entries(viewCounts)) {
            const entry = this.entries.get(id);
            if (entry) entry.drawing = {...entry.drawing, viewCount};
        }
        this.changed();
    }

    private put(id: string, strokes: Set<Stroke>, viewCount: number) {
        const [{userId, username}] = strokes;
        this.entries.set(id, {strokes, drawing: {id, userId, username, bounds: union(Array.from(strokes, boundsOf))!, viewCount}});
    }

    private changed() {
        this.listeners.forEach(listener => listener());
    }
}
