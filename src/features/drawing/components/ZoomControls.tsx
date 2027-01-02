'use client';

import {type LucideIcon, LocateFixed, Maximize, Minus, Plus} from 'lucide-react';
import type {BoardEngine} from '../BoardEngine';
import {homeView, MAX_SCALE, MIN_SCALE, zoomedView} from '../view';

const STEP = 1.5;

function ZoomButton({label, Icon, disabled, onClick}: {label: string; Icon: LucideIcon; disabled?: boolean; onClick: () => void}) {
    return (
        <button type="button" aria-label={label} title={label} disabled={disabled} onClick={onClick}
                className="grid size-9 place-items-center rounded-md hover:bg-white/20 focus-visible:outline-2 focus-visible:outline-blue-400 disabled:opacity-40">
            <Icon className="size-4" aria-hidden="true"/>
        </button>
    );
}

export function ZoomControls({engine, scale}: {engine: BoardEngine; scale: number}) {
    const zoom = (factor: number) => engine.view
        && engine.moveTo(zoomedView(engine.view, engine.view.scale * factor, engine.viewSize.width / 2, engine.viewSize.height / 2, engine.viewSize));
    return (
        <div role="group" aria-label="Zoom" onPointerDown={event => event.stopPropagation()}
             className="absolute bottom-2 left-2 flex cursor-default items-center rounded-lg bg-slate-900/85 p-0.5 text-white shadow-lg">
            <ZoomButton label="Zoom out" Icon={Minus} disabled={scale <= MIN_SCALE * 1.001} onClick={() => zoom(1 / STEP)}/>
            <span className="w-11 text-center text-xs font-medium tabular-nums">{Math.max(1, Math.round(scale * 100))}%</span>
            <ZoomButton label="Zoom in" Icon={Plus} disabled={scale >= MAX_SCALE * 0.999} onClick={() => zoom(STEP)}/>
            <ZoomButton label="Find drawings" Icon={Maximize} onClick={() => engine.showDrawings()}/>
            <ZoomButton label="Back to the center" Icon={LocateFixed} onClick={() => engine.moveTo(homeView(engine.viewSize))}/>
        </div>
    );
}
