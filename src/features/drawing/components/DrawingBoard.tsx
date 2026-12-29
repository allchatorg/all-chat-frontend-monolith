'use client';

import {type PointerEvent as ReactPointerEvent, useEffect, useRef, useState} from 'react';
import {Maximize, Trash2, X, ZoomOut} from 'lucide-react';
import {Button} from '@/components/ui/button';
import {cn} from '@/lib/utils';
import type {BoardSession, BoardState, Pen} from '../BoardSession';
import {BOARD_HEIGHT, BOARD_WIDTH, OVERSCAN, type Stroke} from '../protocol';

const MAX_ZOOM = 5;
/** The largest size in the board's own shape that fits the space around it. */
const PAPER_SIZE = {
    aspectRatio: `${BOARD_WIDTH} / ${BOARD_HEIGHT}`,
    width: `min(100cqw, ${100 * BOARD_WIDTH / BOARD_HEIGHT}cqh)`,
};
/** Filling the space has to make the board at least this much bigger to be worth a button. */
const MIN_FILL_ZOOM = 1.15;
/** Until a stroke has this many coordinates, a second finger means "zoom", not "draw". */
const PINCH_GRACE_COORDINATES = 24;
/** Where the paper is within the space around it, in pixels. */
const FULL_VIEW = {scale: 1, left: 0, top: 0};

interface Found {
    stroke: Stroke;
    /** Where the card goes, as fractions of the space around the board. */
    left: number;
    top: number;
}

interface DrawingBoardProps {
    session: BoardSession;
    state: BoardState;
    pen: Pen;
    /** Clicking shows who drew something instead of drawing. */
    inspecting: boolean;
    label: string;
    onRemoveAuthor: (stroke: Stroke) => void;
}

const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));

export function DrawingBoard({session, state, pen, inspecting, label, onRemoveAuthor}: DrawingBoardProps) {
    const spaceRef = useRef<HTMLDivElement>(null);
    const canvasRef = useRef<HTMLCanvasElement>(null);
    const touches = useRef(new Map<number, {x: number; y: number}>());
    const pinching = useRef(false);
    const drawingPointer = useRef<number | null>(null);
    const view = useRef(FULL_VIEW);
    const [zoomed, setZoomed] = useState(false);
    const [fillZoom, setFillZoom] = useState(1);
    const [found, setFound] = useState<Found | null>(null);

    useEffect(() => canvasRef.current ? session.engine.attach(canvasRef.current) : undefined, [session]);

    const canDraw = state.status === 'ready' && state.canDraw && !inspecting;

    const show = ({scale: wanted, left, top}: typeof FULL_VIEW) => {
        const space = spaceRef.current;
        const paper = canvasRef.current;
        if (!space || !paper) return;
        const scale = clamp(wanted, 1, MAX_ZOOM);
        // Centered while it fits, and without a gap at the edges once it doesn't.
        const place = (offset: number, available: number, size: number) =>
            size <= available ? (available - size) / 2 : clamp(offset, available - size, 0);
        view.current = {
            scale,
            left: place(left, space.clientWidth, paper.offsetWidth * scale),
            top: place(top, space.clientHeight, paper.offsetHeight * scale),
        };
        paper.style.transform = scale === 1 ? ''
            : `translate(${view.current.left - paper.offsetLeft}px, ${view.current.top - paper.offsetTop}px) scale(${scale})`;
        setZoomed(scale > 1);
    };

    const fill = () => {
        const space = spaceRef.current!;
        const paper = canvasRef.current!;
        show({
            scale: fillZoom,
            left: (space.clientWidth - paper.offsetWidth * fillZoom) / 2,
            top: (space.clientHeight - paper.offsetHeight * fillZoom) / 2,
        });
    };

    useEffect(() => {
        const space = spaceRef.current;
        const paper = canvasRef.current;
        if (!space || !paper) return;
        const observer = new ResizeObserver(() => {
            show(view.current);
            if (paper.offsetWidth) setFillZoom(Math.max(space.clientWidth / paper.offsetWidth, space.clientHeight / paper.offsetHeight));
        });
        observer.observe(space);
        return () => observer.disconnect();
    }, []);

    const isOnBoard = ({clientX, clientY}: ReactPointerEvent) => {
        const bounds = canvasRef.current!.getBoundingClientRect();
        const margin = OVERSCAN / BOARD_WIDTH * bounds.width;
        return clientX >= bounds.left - margin && clientX <= bounds.right + margin
            && clientY >= bounds.top - margin && clientY <= bounds.bottom + margin;
    };

    const boardPoint = (event: {clientX: number; clientY: number}): [number, number] => {
        const bounds = canvasRef.current!.getBoundingClientRect();
        return [
            Math.round(clamp((event.clientX - bounds.left) / bounds.width * BOARD_WIDTH, -OVERSCAN, BOARD_WIDTH + OVERSCAN)),
            Math.round(clamp((event.clientY - bounds.top) / bounds.height * BOARD_HEIGHT, -OVERSCAN, BOARD_HEIGHT + OVERSCAN)),
        ];
    };

    const pinch = (pointerId: number, x: number, y: number) => {
        const before = [...touches.current.values()];
        touches.current.set(pointerId, {x, y});
        const after = [...touches.current.values()];
        const bounds = spaceRef.current?.getBoundingClientRect();
        if (!bounds || before.length !== 2) return;
        const spread = ([a, b]: typeof before) => Math.max(1, Math.hypot(a.x - b.x, a.y - b.y));
        const middle = ([a, b]: typeof before) => ({x: (a.x + b.x) / 2 - bounds.left, y: (a.y + b.y) / 2 - bounds.top});
        const from = middle(before);
        const to = middle(after);
        const scale = clamp(view.current.scale * spread(after) / spread(before), 1, MAX_ZOOM);
        const ratio = scale / view.current.scale;
        // Keep the spot between the fingers under the fingers.
        show({scale, left: to.x - (from.x - view.current.left) * ratio, top: to.y - (from.y - view.current.top) * ratio});
    };

    const inspect = (event: ReactPointerEvent) => {
        const bounds = spaceRef.current!.getBoundingClientRect();
        const [x, y] = boardPoint(event);
        const tolerance = 8 * BOARD_WIDTH / canvasRef.current!.getBoundingClientRect().width;
        const stroke = session.engine.strokeAt(x, y, tolerance);
        setFound(stroke && {
            stroke,
            left: (event.clientX - bounds.left) / bounds.width,
            top: (event.clientY - bounds.top) / bounds.height,
        });
    };

    const handlePointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
        if (event.pointerType === 'mouse' && event.button !== 0) return;
        event.currentTarget.setPointerCapture(event.pointerId);
        if (event.pointerType === 'touch') {
            touches.current.set(event.pointerId, {x: event.clientX, y: event.clientY});
            if (touches.current.size === 2 && session.currentLength <= PINCH_GRACE_COORDINATES) {
                session.cancelStroke();
                drawingPointer.current = null;
                pinching.current = true;
            }
            if (touches.current.size > 1) return;
        }
        if (!isOnBoard(event)) return;
        if (inspecting) {
            inspect(event);
        } else if (canDraw && !session.isDrawing) {
            drawingPointer.current = event.pointerId;
            session.startStroke(pen, ...boardPoint(event));
        }
    };

    const handlePointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
        if (pinching.current) {
            if (touches.current.has(event.pointerId)) pinch(event.pointerId, event.clientX, event.clientY);
            return;
        }
        if (drawingPointer.current !== event.pointerId) return;
        const moves = event.nativeEvent.getCoalescedEvents?.() ?? [];
        (moves.length ? moves : [event.nativeEvent]).forEach(move => session.moveStroke(...boardPoint(move)));
    };

    const handlePointerEnd = (event: ReactPointerEvent<HTMLDivElement>) => {
        touches.current.delete(event.pointerId);
        // Lifting one finger of a pinch must not start drawing with the other.
        if (!touches.current.size) pinching.current = false;
        if (drawingPointer.current !== event.pointerId) return;
        drawingPointer.current = null;
        session.endStroke();
    };

    return (
        <div
            ref={spaceRef}
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerEnd}
            onPointerCancel={handlePointerEnd}
            className="relative min-h-0 flex-1 touch-none select-none overflow-hidden rounded-lg [container-type:size]"
        >
            <canvas
                ref={canvasRef}
                role="img"
                aria-label={label}
                style={PAPER_SIZE}
                className={cn(
                    'absolute inset-0 m-auto origin-top-left rounded-lg bg-white',
                    canDraw ? 'cursor-crosshair' : inspecting ? 'cursor-help' : 'cursor-default',
                )}
            />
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
            {state.status === 'unavailable' && (
                <div role="alert" className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-white/85 p-4 text-center text-sm font-medium text-slate-700">
                    The drawing board couldn&apos;t be loaded.
                    <Button type="button" size="sm" onPointerDown={event => event.stopPropagation()} onClick={() => session.retry()}>Try again</Button>
                </div>
            )}
            {inspecting && found && (
                <div
                    role="dialog"
                    aria-label="Who drew this"
                    onPointerDown={event => event.stopPropagation()}
                    className="absolute z-10 w-52 space-y-2 rounded-lg border border-slate-200 bg-white p-3 text-sm text-slate-900 shadow-lg"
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
            {/* Two fingers move the zoomed board, so this is for touch screens only. */}
            {(zoomed || fillZoom >= MIN_FILL_ZOOM) && (
                <Button
                    type="button"
                    size="sm"
                    onPointerDown={event => event.stopPropagation()}
                    onClick={() => zoomed ? show(FULL_VIEW) : fill()}
                    className={cn('absolute bottom-2 right-2 h-9 bg-slate-900/85 text-white ring-1 ring-white/40 hover:bg-slate-900', !zoomed && 'hidden pointer-coarse:inline-flex')}
                >
                    {zoomed ? <ZoomOut aria-hidden="true"/> : <Maximize aria-hidden="true"/>}
                    {zoomed ? 'Whole board' : 'Fill screen'}
                </Button>
            )}
            {zoomed && (
                <p className="pointer-events-none absolute bottom-2 left-2 rounded-md bg-slate-900/85 px-3 py-2 text-xs font-medium text-white">
                    Move with two fingers
                </p>
            )}
        </div>
    );
}
