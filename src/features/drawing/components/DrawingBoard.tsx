'use client';

import {type PointerEvent as ReactPointerEvent, useEffect, useRef, useState} from 'react';
import {Trash2, X} from 'lucide-react';
import {Button} from '@/components/ui/button';
import {cn} from '@/lib/utils';
import {type BoardSession, type BoardState, isDrawingTool, type Pen} from '../BoardSession';
import {BOARD_RADIUS, type Stroke} from '../protocol';
import {contains, pannedView, zoomedView} from '../view';
import {DrawingTag} from './DrawingTag';
import {ZoomControls} from './ZoomControls';

/** Until a stroke has this many coordinates, a second finger means "zoom", not "draw". */
const PINCH_GRACE_COORDINATES = 24;
/** A finger has to move this far before it erases, for the same reason. */
const ERASE_GRACE_PX = 6;
const ERASER_RADIUS_PX = 9;
const INSPECT_TOLERANCE_PX = 8;
/** How long the mouse has to rest on a drawing before it is highlighted. */
const REST_MS = 150;
/** Longer for someone who is drawing, so it doesn't get in the way between two strokes. */
const DRAWING_REST_MS = 700;
/** A finger that moved less than this has tapped. */
const TAP_PX = 6;
const ERASER_CURSOR = `url("data:image/svg+xml,${encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" width="22" height="22"><circle cx="11" cy="11" r="9" fill="white" fill-opacity=".6" stroke="#0f172a" stroke-width="1.5"/></svg>',
)}") 11 11, crosshair`;

interface Found {
    stroke: Stroke;
    /** Where the card goes, as fractions of the screen area of the board. */
    left: number;
    top: number;
}

/** What one pointer is doing, and where it was last. */
interface Gesture {
    kind: 'pan' | 'draw' | 'erase';
    pointerId: number;
    x: number;
    y: number;
    startX: number;
    startY: number;
    /** A finger that may still turn out to be the first of two. */
    undecided?: boolean;
    /** Why it draws nothing, to tell once it is clear that a finger isn't zooming. */
    refusal?: string;
}

interface DrawingBoardProps {
    session: BoardSession;
    state: BoardState;
    pen: Pen;
    label: string;
    onRemoveAuthor: (stroke: Stroke) => void;
}

const isTyping = () => document.activeElement?.matches('input, textarea, [contenteditable="true"]') ?? false;

export function DrawingBoard({session, state, pen, label, onRemoveAuthor}: DrawingBoardProps) {
    const {engine} = session;
    const spaceRef = useRef<HTMLDivElement>(null);
    const canvasRef = useRef<HTMLCanvasElement>(null);
    const touches = useRef(new Map<number, {x: number; y: number}>());
    const pinching = useRef(false);
    const gesture = useRef<Gesture | null>(null);
    const hovering = useRef(false);
    const restTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
    /** Null until the board has a size. */
    const [scale, setScale] = useState<number | null>(null);
    const [panning, setPanning] = useState(false);
    const [spaceHeld, setSpaceHeld] = useState(false);
    const [found, setFound] = useState<Found | null>(null);
    /** The drawing that is highlighted. */
    const [taggedId, setTaggedId] = useState<string | null>(null);

    const {tool} = pen;
    const canDraw = state.status === 'ready' && state.canDraw;

    useEffect(() => {
        const space = spaceRef.current;
        const canvas = canvasRef.current;
        if (!space || !canvas) return;
        const detach = engine.attach(canvas);
        engine.onViewChange = view => {
            setScale(view.scale);
            setFound(null);
            clearTimeout(restTimer.current);
            setTaggedId(null);
        };
        const fit = () => engine.resize({width: space.clientWidth, height: space.clientHeight});
        fit();
        const observer = new ResizeObserver(fit);
        observer.observe(space);

        const handleWheel = (event: WheelEvent) => {
            event.preventDefault();
            if (!engine.view) return;
            const bounds = space.getBoundingClientRect();
            const distance = event.deltaY * (event.deltaMode === WheelEvent.DOM_DELTA_PIXEL ? 1 : 30);
            // Touchpads report pinching as scrolling with Ctrl held, in much smaller steps.
            const change = Math.max(-0.3, Math.min(0.3, -distance * (event.ctrlKey ? 0.01 : 0.002)));
            engine.moveTo(zoomedView(engine.view, engine.view.scale * Math.exp(change), event.clientX - bounds.left, event.clientY - bounds.top, engine.viewSize));
        };
        // React's own wheel events can't stop the page from zooming.
        space.addEventListener('wheel', handleWheel, {passive: false});
        return () => {
            space.removeEventListener('wheel', handleWheel);
            observer.disconnect();
            clearTimeout(restTimer.current);
            engine.onViewChange = null;
            detach();
        };
    }, [engine]);

    // Holding Space moves the board with any tool, as in other drawing apps.
    useEffect(() => {
        const handleKey = (event: KeyboardEvent) => {
            if (event.code !== 'Space') return;
            if (event.type === 'keyup') setSpaceHeld(false);
            else if (hovering.current && !isTyping()) {
                event.preventDefault();
                setSpaceHeld(true);
            }
        };
        const release = () => setSpaceHeld(false);
        window.addEventListener('keydown', handleKey);
        window.addEventListener('keyup', handleKey);
        window.addEventListener('blur', release);
        return () => {
            window.removeEventListener('keydown', handleKey);
            window.removeEventListener('keyup', handleKey);
            window.removeEventListener('blur', release);
        };
    }, []);

    const boardPoint = ({clientX, clientY}: {clientX: number; clientY: number}): [number, number] => {
        const bounds = spaceRef.current!.getBoundingClientRect();
        const view = engine.view!;
        const place = (value: number) => Math.round(Math.max(-BOARD_RADIUS, Math.min(BOARD_RADIUS, value)));
        return [place(view.x + (clientX - bounds.left) / view.scale), place(view.y + (clientY - bounds.top) / view.scale)];
    };

    const eraseTo = (from: {x: number; y: number}, to: {x: number; y: number}) => session.eraseAlong(
        ...boardPoint({clientX: from.x, clientY: from.y}), ...boardPoint({clientX: to.x, clientY: to.y}), ERASER_RADIUS_PX / engine.view!.scale);

    const pinch = (pointerId: number, x: number, y: number) => {
        const before = [...touches.current.values()];
        touches.current.set(pointerId, {x, y});
        const after = [...touches.current.values()];
        const bounds = spaceRef.current!.getBoundingClientRect();
        if (before.length !== 2 || !engine.view) return;
        const spread = ([a, b]: typeof before) => Math.max(1, Math.hypot(a.x - b.x, a.y - b.y));
        const middle = ([a, b]: typeof before) => ({x: (a.x + b.x) / 2 - bounds.left, y: (a.y + b.y) / 2 - bounds.top});
        const from = middle(before);
        const to = middle(after);
        // Keep the spot between the fingers under the fingers.
        const moved = pannedView(engine.view, to.x - from.x, to.y - from.y, engine.viewSize);
        engine.moveTo(zoomedView(moved, moved.scale * spread(after) / spread(before), to.x, to.y, engine.viewSize));
    };

    const inspect = (event: ReactPointerEvent) => {
        const bounds = spaceRef.current!.getBoundingClientRect();
        const stroke = engine.strokeAt(...boardPoint(event), INSPECT_TOLERANCE_PX / engine.view!.scale);
        setFound(stroke ? {
            stroke,
            left: (event.clientX - bounds.left) / bounds.width,
            top: (event.clientY - bounds.top) / bounds.height,
        } : null);
    };

    const hideTag = () => {
        clearTimeout(restTimer.current);
        setTaggedId(null);
    };

    const showTag = (at: {clientX: number; clientY: number}) => {
        if (!engine.view || state.status !== 'ready') return;
        setTaggedId(engine.drawingAt(...boardPoint(at), INSPECT_TOLERANCE_PX / engine.view.scale)?.id ?? null);
    };

    const handleHover = ({target, clientX, clientY}: ReactPointerEvent) => {
        // The buttons and cards on top of the board are part of it too.
        if (target !== canvasRef.current || !engine.view) {
            hideTag();
            return;
        }
        const tagged = taggedId && engine.drawings.get(taggedId);
        if (tagged && !contains(tagged.bounds, ...boardPoint({clientX, clientY}))) setTaggedId(null);
        clearTimeout(restTimer.current);
        restTimer.current = setTimeout(() => showTag({clientX, clientY}),
            isDrawingTool(tool) || tool === 'ERASER' ? DRAWING_REST_MS : REST_MS);
    };

    const endGesture = () => {
        const ended = gesture.current;
        gesture.current = null;
        setPanning(false);
        if (ended?.kind === 'draw') session.endStroke();
        if (ended?.kind === 'erase') session.endErasing();
    };

    const handlePointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
        const {pointerId, pointerType, button, clientX: x, clientY: y} = event;
        const middleButton = pointerType === 'mouse' && button === 1;
        if (!engine.view || pointerType === 'mouse' && button !== 0 && !middleButton) return;
        hideTag();
        event.currentTarget.setPointerCapture(pointerId);
        if (pointerType === 'touch') {
            touches.current.set(pointerId, {x, y});
            const current = gesture.current;
            if (touches.current.size === 2 && !(current?.kind === 'draw' && session.currentLength > PINCH_GRACE_COORDINATES)) {
                if (current?.kind === 'draw') session.cancelStroke();
                endGesture();
                pinching.current = true;
            }
            if (touches.current.size > 1) return;
        }
        if (gesture.current) return;
        const start = {pointerId, x, y, startX: x, startY: y};
        if (middleButton || spaceHeld || tool === 'HAND') {
            // Otherwise the middle button starts the browser's own scrolling.
            event.preventDefault();
            gesture.current = {kind: 'pan', ...start};
            setPanning(true);
        } else if (tool === 'INSPECT') {
            inspect(event);
        } else if (canDraw && tool === 'ERASER') {
            gesture.current = {kind: 'erase', ...start, undecided: pointerType === 'touch'};
            if (pointerType !== 'touch') eraseTo({x, y}, {x, y});
        } else if (canDraw && isDrawingTool(tool)) {
            gesture.current = {kind: 'draw', ...start};
            const refusal = session.startStroke({...pen, tool}, ...boardPoint(event));
            if (refusal && pointerType === 'touch') gesture.current.refusal = refusal;
            else if (refusal) session.onNotice?.(refusal);
        }
    };

    const handlePointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
        const {pointerId, clientX: x, clientY: y} = event;
        if (pinching.current) {
            if (touches.current.has(pointerId)) pinch(pointerId, x, y);
            return;
        }
        const current = gesture.current;
        if (!current && event.pointerType !== 'touch') handleHover(event);
        if (current?.pointerId !== pointerId || !engine.view) return;
        if (current.kind === 'pan') {
            engine.moveTo(pannedView(engine.view, x - current.x, y - current.y, engine.viewSize));
        } else if (current.kind === 'erase') {
            if (current.undecided && Math.hypot(x - current.x, y - current.y) < ERASE_GRACE_PX) return;
            current.undecided = false;
            eraseTo(current, {x, y});
        } else {
            const moves = event.nativeEvent.getCoalescedEvents?.() ?? [];
            (moves.length ? moves : [event.nativeEvent]).forEach(move => session.moveStroke(...boardPoint(move), move.timeStamp));
        }
        current.x = x;
        current.y = y;
    };

    const handlePointerEnd = (event: ReactPointerEvent<HTMLDivElement>) => {
        touches.current.delete(event.pointerId);
        // Lifting one finger of a pinch must not start drawing with the other.
        if (!touches.current.size) pinching.current = false;
        const current = gesture.current;
        if (current?.pointerId !== event.pointerId) return;
        if (current.undecided && event.type === 'pointerup') eraseTo(current, current);
        if (current.refusal && event.type === 'pointerup') session.onNotice?.(current.refusal);
        endGesture();
        // Fingers can't hover, so they tap with the hand instead.
        if (current.kind === 'pan' && event.pointerType === 'touch' && event.type === 'pointerup'
            && Math.hypot(event.clientX - current.startX, event.clientY - current.startY) < TAP_PX) showTag(event);
    };

    return (
        <div
            ref={spaceRef}
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerEnd}
            onPointerCancel={handlePointerEnd}
            onPointerEnter={() => { hovering.current = true; }}
            onPointerLeave={event => {
                hovering.current = false;
                // A finger also leaves when it is lifted, which is when a tap shows the tag.
                if (event.pointerType !== 'touch') hideTag();
            }}
            style={tool === 'ERASER' && canDraw && !panning && !spaceHeld ? {cursor: ERASER_CURSOR} : undefined}
            className={cn(
                'relative min-h-0 flex-1 touch-none select-none overflow-hidden rounded-lg bg-white',
                panning ? 'cursor-grabbing' : spaceHeld || tool === 'HAND' ? 'cursor-grab'
                    : tool === 'INSPECT' ? 'cursor-help' : canDraw ? 'cursor-crosshair' : 'cursor-default',
            )}
        >
            <canvas ref={canvasRef} role="img" aria-label={label} className="absolute inset-0 size-full"/>
            {state.status === 'ready' && state.isBlank && !session.isDrawing && (
                <p className="pointer-events-none absolute inset-0 flex items-center justify-center p-4 text-center text-sm font-medium text-slate-500">
                    {state.canDraw ? 'This board is blank. Draw something!' : 'Nobody has drawn anything here yet.'}
                </p>
            )}
            {state.status === 'connecting' && (
                // Usually over before this appears.
                <p role="status" className="pointer-events-none absolute left-1/2 top-3 -translate-x-1/2 rounded-full bg-slate-900/85 px-3 py-1 text-xs font-medium text-white animate-in fade-in-0 fill-mode-both [animation-delay:600ms]">
                    Connecting…
                </p>
            )}
            {taggedId && <DrawingTag engine={engine} drawingId={taggedId}/>}
            {scale !== null && <ZoomControls engine={engine} scale={scale}/>}
            {state.status === 'unavailable' && (
                <div role="alert" className="absolute inset-0 flex cursor-default flex-col items-center justify-center gap-3 bg-white/85 p-4 text-center text-sm font-medium text-slate-700">
                    The drawing board couldn&apos;t be loaded.
                    <Button type="button" size="sm" onPointerDown={event => event.stopPropagation()} onClick={() => session.retry()}>Try again</Button>
                </div>
            )}
            {tool === 'INSPECT' && found && (
                <div
                    role="dialog"
                    aria-label="Who drew this"
                    onPointerDown={event => event.stopPropagation()}
                    className="absolute z-10 w-52 cursor-default space-y-2 rounded-lg border border-slate-200 bg-white p-3 text-sm text-slate-900 shadow-lg"
                    style={{
                        [found.left > 0.5 ? 'right' : 'left']: `${(found.left > 0.5 ? 1 - found.left : found.left) * 100}%`,
                        [found.top > 0.5 ? 'bottom' : 'top']: `${(found.top > 0.5 ? 1 - found.top : found.top) * 100}%`,
                    }}
                >
                    <div className="flex items-start justify-between gap-2">
                        <p className="min-w-0 break-words">Drawn by <strong>{found.stroke.username}</strong></p>
                        <button type="button" aria-label="Close" onClick={() => setFound(null)} className="shrink-0 rounded p-0.5 text-slate-500 hover:bg-slate-100">
                            <X className="h-4 w-4" aria-hidden="true"/>
                        </button>
                    </div>
                    <Button type="button" size="sm" variant="destructive" className="w-full" onClick={() => {
                        setFound(null);
                        onRemoveAuthor(found.stroke);
                    }}>
                        <Trash2 aria-hidden="true"/>
                        Remove their strokes
                    </Button>
                </div>
            )}
        </div>
    );
}
