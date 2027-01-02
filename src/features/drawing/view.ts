import {BOARD_RADIUS} from './protocol';

/** Which part of the board is on screen: its top left corner on the board, and screen pixels per board unit. */
export interface View {
    x: number;
    y: number;
    scale: number;
}

export interface Size {
    width: number;
    height: number;
}

export interface Bounds {
    left: number;
    top: number;
    right: number;
    bottom: number;
}

export const MIN_SCALE = 0.02;
export const MAX_SCALE = 3;
/** How much of the screen a drawing fills when it is brought into view. */
const FILL = 0.85;
/** A new board opens with about this much of its width in view, however wide the screen is. */
const HOME_WIDTH = 1_600;
const MIN_HOME_SCALE = 0.4;

const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));

/** Keeps the screen on the board. */
function within({x, y, scale}: View, {width, height}: Size): View {
    return {
        scale,
        x: clamp(x, -BOARD_RADIUS, BOARD_RADIUS - width / scale),
        y: clamp(y, -BOARD_RADIUS, BOARD_RADIUS - height / scale),
    };
}

const centered = (x: number, y: number, scale: number, size: Size): View =>
    within({x: x - size.width / 2 / scale, y: y - size.height / 2 / scale, scale}, size);

export const homeView = (size: Size): View => centered(0, 0, clamp(size.width / HOME_WIDTH, MIN_HOME_SCALE, 1), size);

const fitScale = ({left, top, right, bottom}: Bounds, {width, height}: Size) =>
    Math.min(width / (right - left), height / (bottom - top)) * FILL;

/** Shows all of an area with some space around it, but never closer than its real size. */
export const fitView = (area: Bounds, size: Size): View => centered(
    (area.left + area.right) / 2, (area.top + area.bottom) / 2, clamp(fitScale(area, size), MIN_SCALE, 1), size);

/** Moves the board along with a pointer that moved this many pixels. */
export const pannedView = (view: View, dx: number, dy: number, size: Size): View =>
    within({...view, x: view.x - dx / view.scale, y: view.y - dy / view.scale}, size);

/** Zooms while the spot at this position on screen stays where it is. */
export function zoomedView(view: View, wanted: number, x: number, y: number, size: Size): View {
    const scale = clamp(wanted, MIN_SCALE, MAX_SCALE);
    return within({scale, x: view.x + x / view.scale - x / scale, y: view.y + y / view.scale - y / scale}, size);
}

/** The same middle of the board on a screen of another size. */
export const resizedView = (view: View, from: Size, to: Size): View => centered(
    view.x + from.width / 2 / view.scale, view.y + from.height / 2 / view.scale,
    view.scale, to);

export const overlaps = (a: Bounds, b: Bounds) =>
    a.left <= b.right && a.right >= b.left && a.top <= b.bottom && a.bottom >= b.top;

export const contains = ({left, top, right, bottom}: Bounds, x: number, y: number) =>
    x >= left && x <= right && y >= top && y <= bottom;

/** The part of the board that is on screen. */
export const areaInView = ({x, y, scale}: View, {width, height}: Size): Bounds =>
    ({left: x, top: y, right: x + width / scale, bottom: y + height / scale});

export const surfaceOf = ({left, top, right, bottom}: Bounds) => Math.max(0, right - left) * Math.max(0, bottom - top);

/** Whether at least half of something is on screen or, when it is too big for that, it fills half of the screen. */
export function isMostlyIn(screen: Bounds, bounds: Bounds): boolean {
    const shown = surfaceOf({
        left: Math.max(screen.left, bounds.left), top: Math.max(screen.top, bounds.top),
        right: Math.min(screen.right, bounds.right), bottom: Math.min(screen.bottom, bounds.bottom),
    });
    return shown >= Math.min(surfaceOf(screen), surfaceOf(bounds)) / 2;
}

/** The smallest area that contains all of these, or null without any. */
export const union = (all: Bounds[]): Bounds | null => all.length ? all.reduce((a, b) => ({
    left: Math.min(a.left, b.left), top: Math.min(a.top, b.top),
    right: Math.max(a.right, b.right), bottom: Math.max(a.bottom, b.bottom),
})) : null;

/** One area with everything in it or, when that is too much for the screen, one for each neighborhood, busiest first. */
export function drawnAreas(all: Bounds[], size: Size): Bounds[] {
    const everything = union(all);
    if (!everything) return [];
    if (fitScale(everything, size) >= MIN_SCALE) return [everything];
    const reach = Math.min(size.width, size.height) * FILL / MIN_SCALE;
    const place = (from: number, to: number) => Math.round((from + to) / 2 / reach);
    const neighborhoods = new Map<string, Bounds[]>();
    for (const bounds of all) {
        const key = `${place(bounds.left, bounds.right)},${place(bounds.top, bounds.bottom)}`;
        const known = neighborhoods.get(key);
        if (known) known.push(bounds);
        else neighborhoods.set(key, [bounds]);
    }
    return [...neighborhoods.values()].sort((a, b) => b.length - a.length).map(neighborhood => union(neighborhood)!);
}
