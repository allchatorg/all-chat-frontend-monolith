import {isFreehand, type Share, type Stroke} from './protocol';
import type {Bounds} from './view';

const ELLIPSE_SEGMENTS = 48;
/** Lines stay this much further apart than the backend asks for, so that it never has to stop one that was fine here. */
const CLEARANCE = 1;
const boundsCache = new WeakMap<Line, Bounds>();

/** What decides where a stroke runs. */
export type Line = Pick<Stroke, 'tool' | 'points' | 'size'>;

/** The line a tool leaves behind, as flat x,y pairs. The backend works with the same one. */
function outline({tool, points}: Line): number[] {
    if (isFreehand(tool) || tool === 'LINE') return points;
    const [x0, y0, x1, y1] = points;
    if (tool === 'RECTANGLE') return [x0, y0, x1, y0, x1, y1, x0, y1, x0, y0];
    const result: number[] = [];
    for (let i = 0; i <= ELLIPSE_SEGMENTS; i++) {
        const angle = Math.PI * 2 * i / ELLIPSE_SEGMENTS;
        result.push(Math.round((x0 + x1) / 2 + Math.cos(angle) * (x1 - x0) / 2), Math.round((y0 + y1) / 2 + Math.sin(angle) * (y1 - y0) / 2));
    }
    return result;
}

/** The area a finished stroke covers. Remembered, so not for strokes that still grow. */
export function boundsOf(stroke: Line): Bounds {
    const known = boundsCache.get(stroke);
    if (known) return known;
    const {points, size} = stroke;
    const bounds = {left: Infinity, top: Infinity, right: -Infinity, bottom: -Infinity};
    for (let i = 0; i < points.length; i += 2) {
        bounds.left = Math.min(bounds.left, points[i] - size / 2);
        bounds.right = Math.max(bounds.right, points[i] + size / 2);
        bounds.top = Math.min(bounds.top, points[i + 1] - size / 2);
        bounds.bottom = Math.max(bounds.bottom, points[i + 1] + size / 2);
    }
    boundsCache.set(stroke, bounds);
    return bounds;
}

/** What a stroke takes up of its author's share. The backend counts the same way. */
export function shareOf({tool, points, size}: Line): Share {
    let length = size;
    if (tool === 'RECTANGLE' || tool === 'ELLIPSE') {
        length += 2 * (Math.abs(points[2] - points[0]) + Math.abs(points[3] - points[1]));
    } else {
        for (let i = 2; i < points.length; i += 2) length += Math.hypot(points[i] - points[i - 2], points[i + 1] - points[i - 1]);
    }
    return {strokes: 1, coordinates: points.length, paint: length * size};
}

/** How the board is painted: pixels per board unit, and the spot on the board that coordinates are counted from. */
export interface Lens {
    scale: number;
    x: number;
    y: number;
}

/**
 * Paints in board units, counted from a spot nearby because a canvas gets inaccurate with very large numbers.
 * The scale decides how much detail is worth painting.
 * With an area, the parts of a brush stroke that don't reach into it are left out, which saves most of the work
 * when only a small part of a crowded board is painted.
 */
export function paintStroke(context: CanvasRenderingContext2D, stroke: Stroke, lens: Lens, area?: Bounds) {
    const {tool, points, size, color} = stroke;
    if (points.length < 2) return;
    const reach = Math.max(size, 0.8 / lens.scale) / 2;
    context.lineCap = 'round';
    context.lineJoin = 'round';
    // Even the thinnest line stays visible from far away.
    context.lineWidth = reach * 2;
    context.strokeStyle = color;
    context.beginPath();
    if (points.length === 2) {
        context.fillStyle = color;
        context.arc(points[0] - lens.x, points[1] - lens.y, reach, 0, Math.PI * 2);
        context.fill();
        return;
    }
    if (tool === 'ELLIPSE') {
        const [x0, y0, x1, y1] = points;
        context.ellipse((x0 + x1) / 2 - lens.x, (y0 + y1) / 2 - lens.y, Math.abs(x1 - x0) / 2, Math.abs(y1 - y0) / 2, 0, 0, Math.PI * 2);
    } else if (isFreehand(tool)) {
        paintBrushLine(context, points, lens, area && {
            left: area.left - reach - lens.x, top: area.top - reach - lens.y,
            right: area.right + reach - lens.x, bottom: area.bottom + reach - lens.y,
        });
    } else {
        const line = outline(stroke);
        context.moveTo(line[0] - lens.x, line[1] - lens.y);
        for (let i = 2; i < line.length; i += 2) context.lineTo(line[i] - lens.x, line[i + 1] - lens.y);
    }
    context.stroke();
}

/** The area is counted from the same spot as what gets painted. */
function paintBrushLine(context: CanvasRenderingContext2D, points: number[], lens: Lens, area?: Bounds) {
    const detail = 0.75 / lens.scale;
    let x = points[0] - lens.x;
    let y = points[1] - lens.y;
    let fromX = x;
    let fromY = y;
    let connected = false;
    const curveTo = (toX: number, toY: number) => {
        const reaches = !area || Math.min(fromX, x, toX) <= area.right && Math.max(fromX, x, toX) >= area.left
            && Math.min(fromY, y, toY) <= area.bottom && Math.max(fromY, y, toY) >= area.top;
        if (reaches) {
            if (!connected) context.moveTo(fromX, fromY);
            context.quadraticCurveTo(x, y, toX, toY);
        }
        connected = reaches;
        fromX = toX;
        fromY = toY;
    };
    // Curve through the midpoints so quick strokes don't show corners.
    for (let i = 2; i < points.length - 2; i += 2) {
        const nextX = points[i] - lens.x;
        const nextY = points[i + 1] - lens.y;
        if (Math.abs(nextX - x) + Math.abs(nextY - y) < detail) continue;
        x = nextX;
        y = nextY;
        curveTo((x + points[i + 2] - lens.x) / 2, (y + points[i + 3] - lens.y) / 2);
    }
    x = points[points.length - 2] - lens.x;
    y = points[points.length - 1] - lens.y;
    curveTo(x, y);
}

/** Whether a spot is on a finished stroke, or at most this far from its edge. */
export function touches(stroke: Stroke, x: number, y: number, tolerance: number): boolean {
    const bounds = boundsOf(stroke);
    if (x < bounds.left - tolerance || x > bounds.right + tolerance || y < bounds.top - tolerance || y > bounds.bottom + tolerance) return false;
    const reach = stroke.size / 2 + tolerance;
    const line = outline(stroke);
    for (let segment = 0; isSegment(line, segment); segment += 2) if (distanceTo(line, segment, x, y) <= reach) return true;
    return false;
}

/** How far a spot is from the edge of a stroke; 0 when it is on it. */
export function gapTo(stroke: Line, x: number, y: number): number {
    const line = outline(stroke);
    let distance = Infinity;
    for (let segment = 0; isSegment(line, segment); segment += 2) distance = Math.min(distance, distanceTo(line, segment, x, y));
    return Math.max(0, distance - stroke.size / 2);
}

/** Whether two strokes would touch each other. The backend decides the same way. */
export function runsInto(stroke: Line, other: Line): boolean {
    const line = outline(stroke);
    const otherLine = outline(other);
    const reach = (stroke.size + other.size) / 2 + CLEARANCE;
    for (let a = 0; isSegment(line, a); a += 2) {
        for (let b = 0; isSegment(otherLine, b); b += 2) if (areWithin(reach, line, a, otherLine, b)) return true;
    }
    return false;
}

// A segment is named by the place of its first coordinate in the line. A dot is a single segment without length.

const isSegment = (line: number[], segment: number) => segment === 0 || segment + 3 < line.length;

const endOf = (line: number[], segment: number) => Math.min(line.length - 2, segment + 2);

function distanceTo(line: number[], segment: number, x: number, y: number): number {
    const end = endOf(line, segment);
    const dx = line[end] - line[segment];
    const dy = line[end + 1] - line[segment + 1];
    const length = dx * dx + dy * dy;
    const along = length ? Math.max(0, Math.min(1, ((x - line[segment]) * dx + (y - line[segment + 1]) * dy) / length)) : 0;
    return Math.hypot(x - line[segment] - along * dx, y - line[segment + 1] - along * dy);
}

function areWithin(reach: number, a: number[], segmentA: number, b: number[], segmentB: number): boolean {
    const endA = endOf(a, segmentA);
    const endB = endOf(b, segmentB);
    // Most are nowhere near each other, so this comes first.
    for (const axis of [0, 1]) {
        if (Math.max(a[segmentA + axis], a[endA + axis]) + reach < Math.min(b[segmentB + axis], b[endB + axis])
            || Math.min(a[segmentA + axis], a[endA + axis]) - reach > Math.max(b[segmentB + axis], b[endB + axis])) return false;
    }
    if (areOpposite(a, segmentA, endA, b, segmentB, endB) && areOpposite(b, segmentB, endB, a, segmentA, endA)) return true;
    // Unless they cross, they are closest at one of the ends.
    return distanceTo(a, segmentA, b[segmentB], b[segmentB + 1]) < reach || distanceTo(a, segmentA, b[endB], b[endB + 1]) < reach
        || distanceTo(b, segmentB, a[segmentA], a[segmentA + 1]) < reach || distanceTo(b, segmentB, a[endA], a[endA + 1]) < reach;
}

/** Whether two spots are on opposite sides of the line through a segment. */
function areOpposite(line: number[], start: number, end: number, other: number[], one: number, two: number): boolean {
    const side = (spot: number) => Math.sign((line[end] - line[start]) * (other[spot + 1] - line[start + 1])
        - (line[end + 1] - line[start + 1]) * (other[spot] - line[start]));
    return side(one) * side(two) < 0;
}
