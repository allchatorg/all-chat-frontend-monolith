'use client';

import {useLayoutEffect, useRef, useSyncExternalStore} from 'react';
import {Eye} from 'lucide-react';
import type {BoardEngine} from '../BoardEngine';

/** Space between a drawing and its outline, in pixels. */
const MARGIN = 6;
const LABEL_HEIGHT = 24;
/** Between the label and the outline, and between the label and the edge of the board. */
const LABEL_GAP = 4;

/**
 * Makes one drawing stand out from everything around and on top of it, and tells who made it and how many
 * people have seen it. Belongs to one view of the board, so it has to go when the view changes.
 */
export function DrawingTag({engine, drawingId}: {engine: BoardEngine; drawingId: string}) {
    const {drawings, view, viewSize: {width, height}} = engine;
    const canvasRef = useRef<HTMLCanvasElement>(null);
    const drawing = useSyncExternalStore(drawings.subscribe, () => drawings.get(drawingId), () => undefined);

    // A drawing is replaced whenever it changes, so someone adding to it shows up here too.
    useLayoutEffect(() => {
        if (drawing && canvasRef.current) engine.paintDrawing(canvasRef.current, drawing.id);
    }, [engine, drawing]);

    if (!drawing || !view) return null;

    const {userId, username, bounds, viewCount} = drawing;
    // Edges that are out of view stay just out of view, since a drawing can be far bigger than the screen.
    const left = Math.max(-MARGIN, (bounds.left - view.x) * view.scale - MARGIN);
    const top = Math.max(-MARGIN, (bounds.top - view.y) * view.scale - MARGIN);
    const right = Math.min(width + MARGIN, (bounds.right - view.x) * view.scale + MARGIN);
    const bottom = Math.min(height + MARGIN, (bounds.bottom - view.y) * view.scale + MARGIN);
    return (
        <div className="pointer-events-none absolute inset-0 animate-in fade-in-0">
            {/* The white fades everything else, and the drawing is painted on it in its own colors. */}
            <canvas ref={canvasRef} aria-hidden="true" className="absolute inset-0 size-full bg-white/80"/>
            <div className="absolute rounded-md border-2 border-dashed border-blue-600/70"
                 style={{left, top, width: right - left, height: bottom - top}}/>
            <p className="absolute flex items-center gap-1.5 whitespace-nowrap rounded-full bg-slate-900/85 px-2.5 text-xs font-medium tabular-nums text-white shadow"
               style={{
                   height: LABEL_HEIGHT,
                   // It starts or ends with the outline, whichever leaves it at least half of the board.
                   ...(left <= width / 2 ? {left: Math.max(LABEL_GAP, left)} : {right: Math.max(LABEL_GAP, width - right)}),
                   maxWidth: width / 2 - LABEL_GAP,
                   top: Math.max(LABEL_GAP, Math.min(height - LABEL_HEIGHT - LABEL_GAP, top - LABEL_HEIGHT - LABEL_GAP)),
               }}>
                <span className="min-w-0 truncate font-semibold">{userId === engine.userId ? 'You' : username}</span>
                <Eye className="size-3.5 shrink-0" aria-hidden="true"/>
                {viewCount === 0 ? 'No views yet' : `${viewCount.toLocaleString('en')} ${viewCount === 1 ? 'view' : 'views'}`}
            </p>
        </div>
    );
}
