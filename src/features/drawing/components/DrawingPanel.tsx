'use client';

import {type KeyboardEvent, type ReactNode, useEffect, useRef, useState, useSyncExternalStore} from 'react';
import {toast} from 'sonner';
import {ConfirmModal} from '@/components/ConfirmModal';
import {useDialog} from '@/components/providers/DialogProvider';
import {apiErrorMessage} from '@/lib/apiError';
import {BoardSession, type BoardState, type Pen, type Tool} from '../BoardSession';
import {clearBoard, removeStrokesBy, type Stroke} from '../protocol';
import {DrawingBoard} from './DrawingBoard';
import {DrawingToolbar} from './DrawingToolbar';

const DEFAULT_PEN: Pen = {tool: 'BRUSH', color: '#111827', size: 8};
/** Survives switching rooms, which mounts a new panel. */
let lastPen = DEFAULT_PEN;

/** Render it with a key of room and user: a panel belongs to one board. */
export interface DrawingPanelProps {
    roomId: number;
    roomName: string;
    userId: number;
    /** People whose strokes this user doesn't want to see. */
    hiddenUserIds: number[];
    /** Any value that changes when this user's rights in the room may have changed. */
    accessKey: string;
    /** Why this user can only watch, and what to do about it. */
    viewOnlyNotice?: ReactNode;
    onClose: () => void;
}

export function DrawingPanel({
    roomId, roomName, userId, hiddenUserIds, accessKey, viewOnlyNotice, onClose,
}: DrawingPanelProps) {
    const [session] = useState(() => {
        const created = new BoardSession(roomId, userId);
        // Before the first paint, so hidden strokes don't flash up.
        created.engine.hideUsers(hiddenUserIds);
        return created;
    });
    const state: BoardState = useSyncExternalStore(session.subscribe, session.getState, session.getState);
    const [pen, setPen] = useState(lastPen);
    const {open, close} = useDialog();
    const hiddenKey = hiddenUserIds.join(',');

    useEffect(() => {
        // One at a time, however often it happens.
        session.onNotice = message => toast.error(message, {id: 'drawing-board'});
        session.open();
        return () => session.close();
    }, [session]);

    useEffect(() => session.engine.hideUsers(hiddenKey ? hiddenKey.split(',').map(Number) : []), [session, hiddenKey]);

    // Opening the board already asks for permissions; ask again only when something changed.
    const knownAccessKey = useRef(accessKey);
    useEffect(() => {
        if (knownAccessKey.current === accessKey) return;
        knownAccessKey.current = accessKey;
        session.refreshPermissions();
    }, [session, accessKey]);

    // Someone who can't use the chosen tool can still look around with the hand.
    const isAllowed = pen.tool === 'INSPECT' ? state.canModerate : state.canDraw || state.status === 'connecting';
    const tool: Tool = isAllowed ? pen.tool : 'HAND';

    const changePen = (next: Pen) => {
        lastPen = next;
        setPen(next);
    };

    const confirm = (title: string, description: string, action: () => Promise<void>) => open(
        <ConfirmModal
            title={title}
            description={description}
            onClose={close}
            onConfirm={async () => {
                try {
                    await action();
                    close();
                } catch (error) {
                    toast.error(apiErrorMessage(error));
                }
            }}
        />, {title});

    const handleClear = () => confirm('Clear the whole board?',
        `This removes everyone's drawings in "${roomName}". It can't be undone.`, () => clearBoard(roomId));

    const handleRemoveAuthor = ({userId, username}: Stroke) => confirm(`Remove everything ${username} drew?`,
        `This removes all of ${username}'s strokes from the board in "${roomName}". It can't be undone.`,
        () => removeStrokesBy(roomId, userId));

    const handleKeyDown = (event: KeyboardEvent) => {
        if (event.key.toLowerCase() !== 'z' || !(event.ctrlKey || event.metaKey) || event.shiftKey || event.altKey) return;
        event.preventDefault();
        session.undo();
    };

    return (
        // Focusable, so Ctrl+Z undoes a stroke after drawing and still undoes text in the composer.
        <section aria-label="Drawing board" tabIndex={-1} onKeyDown={handleKeyDown}
                 className="flex min-h-0 w-full flex-1 flex-col gap-2 outline-none">
            <DrawingToolbar
                state={state}
                pen={{...pen, tool}}
                onPenChange={changePen}
                onNewDrawingChange={newDrawing => session.setNewDrawing(newDrawing)}
                onUndo={() => session.undo()}
                onClear={handleClear}
                viewOnlyNotice={viewOnlyNotice}
                onClose={onClose}
            />
            <DrawingBoard
                session={session}
                state={state}
                pen={{...pen, tool}}
                label={`Shared drawing board of ${roomName}`}
                onRemoveAuthor={handleRemoveAuthor}
            />
        </section>
    );
}
