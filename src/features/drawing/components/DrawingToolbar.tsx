'use client';

import type {ReactNode} from 'react';
import {
    Brush, Circle, Eraser, FilePlus2, Hand, type LucideIcon, Palette, Slash, Square, Trash2, Undo2, UserSearch, X,
} from 'lucide-react';
import {Button} from '@/components/ui/button';
import {Popover, PopoverContent, PopoverTrigger} from '@/components/ui/popover';
import {Slider} from '@/components/ui/slider';
import {cn} from '@/lib/utils';
import {type BoardState, isDrawingTool, type Pen, type Tool} from '../BoardSession';
import {MAX_SIZE, MIN_SIZE} from '../protocol';

const TOOLS: {tool: Tool; label: string; hint?: string; staffHint?: string; Icon: LucideIcon}[] = [
    {tool: 'HAND', label: 'Hand', hint: 'Move around (or hold Space)', Icon: Hand},
    {tool: 'BRUSH', label: 'Brush', Icon: Brush},
    {tool: 'ERASER', label: 'Eraser', hint: 'Erase your own drawings', staffHint: "Erase anyone's drawings", Icon: Eraser},
    {tool: 'LINE', label: 'Line', Icon: Slash},
    {tool: 'RECTANGLE', label: 'Rectangle', Icon: Square},
    {tool: 'ELLIPSE', label: 'Ellipse', Icon: Circle},
];

const COLORS: {value: string; name: string}[] = [
    {value: '#111827', name: 'Black'}, {value: '#6b7280', name: 'Gray'}, {value: '#ffffff', name: 'White'},
    {value: '#92400e', name: 'Brown'}, {value: '#ef4444', name: 'Red'}, {value: '#f97316', name: 'Orange'},
    {value: '#facc15', name: 'Yellow'}, {value: '#22c55e', name: 'Green'}, {value: '#15803d', name: 'Dark green'},
    {value: '#14b8a6', name: 'Teal'}, {value: '#38bdf8', name: 'Light blue'}, {value: '#2563eb', name: 'Blue'},
    {value: '#8b5cf6', name: 'Purple'}, {value: '#ec4899', name: 'Pink'}, {value: '#fbcfa8', name: 'Peach'},
];

// The glass look forces its own background, so the selected button has to do without it.
const buttonClassName = (selected = false) => cn('h-9 w-9 shrink-0 p-0 backdrop-filter-none',
    selected ? 'bg-blue-600 text-white hover:bg-blue-700 hover:text-white' : 'glass-control');

// They open over the white board, where the usual see-through background would make them unreadable.
const menuClassName = '[--glass-popover-bg:var(--glass-dialog-bg)] p-3';
const MENU_EDGE_GAP_PX = 8;

interface DrawingToolbarProps {
    state: BoardState;
    pen: Pen;
    onPenChange: (pen: Pen) => void;
    onNewDrawingChange: (newDrawing: boolean) => void;
    onUndo: () => void;
    onClear: () => void;
    /** Takes the place of the tools for someone who can only watch. */
    viewOnlyNotice?: ReactNode;
    onClose: () => void;
}

export function DrawingToolbar({
    state, pen, onPenChange, onNewDrawingChange, onUndo, onClear, viewOnlyNotice, onClose,
}: DrawingToolbarProps) {
    const drawingTool = isDrawingTool(pen.tool) ? pen.tool : 'BRUSH';
    const changeColor = (color: string) => onPenChange({...pen, color, tool: drawingTool});
    const toggleNewDrawing = () => {
        onNewDrawingChange(!state.newDrawing);
        if (!state.newDrawing) onPenChange({...pen, tool: drawingTool});
    };
    // Don't wait for the server to show the tools, unless it is already clear that they won't be available.
    const showTools = state.status === 'connecting' ? !viewOnlyNotice : state.canDraw;
    return (
        <div className="flex shrink-0 items-start gap-1.5">
            <div role="toolbar" aria-label="Drawing tools" className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5">
                {showTools ? (
                    <>
                        {TOOLS.map(({tool, label, hint, staffHint, Icon}) => (
                            <Button key={tool} type="button" variant="ghost" className={buttonClassName(pen.tool === tool)} aria-label={label}
                                    title={(state.canModerate && staffHint) || hint || label} aria-pressed={pen.tool === tool}
                                    onClick={() => onPenChange({...pen, tool})}>
                                <Icon aria-hidden="true"/>
                            </Button>
                        ))}
                        <Button type="button" variant="ghost" className={buttonClassName(state.newDrawing)} aria-label="New drawing"
                                title="New drawing with its own views, even on top of your old one"
                                aria-pressed={state.newDrawing} disabled={!state.canDraw} onClick={toggleNewDrawing}>
                            <FilePlus2 aria-hidden="true"/>
                        </Button>
                        <Popover>
                            <PopoverTrigger asChild>
                                <Button type="button" variant="ghost" className={cn(buttonClassName(), 'flex-col gap-0.5')} aria-label="Color" title="Color">
                                    <Palette aria-hidden="true"/>
                                    <span className="h-1.5 w-5 rounded-full ring-1 ring-white/80" style={{backgroundColor: pen.color}}/>
                                </Button>
                            </PopoverTrigger>
                            <PopoverContent collisionPadding={MENU_EDGE_GAP_PX} className={cn(menuClassName, 'w-56 space-y-3')}>
                                <div className="grid grid-cols-5 gap-2">
                                    {COLORS.map(({value, name}) => (
                                        <button key={value} type="button" aria-label={name} title={name} aria-pressed={pen.color === value}
                                                onClick={() => changeColor(value)}
                                                className="size-8 rounded-full border border-white/70 shadow ring-1 ring-black/25 aria-pressed:ring-[3px] aria-pressed:ring-blue-500"
                                                style={{backgroundColor: value}}/>
                                    ))}
                                </div>
                                <label className="flex items-center justify-between gap-3 text-sm font-medium">
                                    Custom color
                                    <input type="color" value={pen.color}
                                           onChange={event => changeColor(event.target.value)}
                                           className="h-8 w-12 cursor-pointer rounded border-0 bg-transparent p-0"/>
                                </label>
                            </PopoverContent>
                        </Popover>
                        <Popover>
                            <PopoverTrigger asChild>
                                <Button type="button" variant="ghost" className={buttonClassName()} aria-label={`Size, ${pen.size}`} title="Size">
                                    <span className="rounded-full bg-current" style={{width: 4 + pen.size / MAX_SIZE * 16, height: 4 + pen.size / MAX_SIZE * 16}}/>
                                </Button>
                            </PopoverTrigger>
                            <PopoverContent collisionPadding={MENU_EDGE_GAP_PX} className={cn(menuClassName, 'w-60')}>
                                <div className="flex items-center justify-between text-sm font-medium">
                                    <span>Size</span><span>{pen.size}</span>
                                </div>
                                <Slider aria-label="Size" min={MIN_SIZE} max={MAX_SIZE} step={1} value={[pen.size]}
                                        onValueChange={([size]) => onPenChange({...pen, size})}/>
                            </PopoverContent>
                        </Popover>
                        <Button type="button" variant="ghost" className={buttonClassName()} aria-label="Undo" title="Undo (Ctrl+Z)"
                                disabled={!state.canDraw || !state.canUndo} onClick={onUndo}>
                            <Undo2 aria-hidden="true"/>
                        </Button>
                    </>
                ) : state.status !== 'unavailable' && (
                    <div className="flex min-h-9 min-w-0 items-center text-sm text-muted-foreground">
                        {viewOnlyNotice ?? 'You can watch this board, but not draw on it.'}
                    </div>
                )}
                {state.canModerate && (
                    <>
                        <Button type="button" variant="ghost" className={buttonClassName(pen.tool === 'INSPECT')} aria-label="See who drew something" title="See who drew something"
                                aria-pressed={pen.tool === 'INSPECT'} onClick={() => onPenChange({...pen, tool: pen.tool === 'INSPECT' ? 'HAND' : 'INSPECT'})}>
                            <UserSearch aria-hidden="true"/>
                        </Button>
                        <Button type="button" variant="ghost" className={cn(buttonClassName(), 'text-red-500')} aria-label="Clear the whole board" title="Clear the whole board"
                                disabled={state.isBlank} onClick={onClear}>
                            <Trash2 aria-hidden="true"/>
                        </Button>
                    </>
                )}
            </div>
            <Button type="button" variant="ghost" className={buttonClassName()} aria-label="Close drawing board" title="Close drawing board" onClick={onClose}>
                <X aria-hidden="true"/>
            </Button>
        </div>
    );
}
