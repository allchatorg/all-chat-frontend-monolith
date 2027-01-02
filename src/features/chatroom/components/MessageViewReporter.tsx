import {useEffect, useRef, type RefObject} from 'react';
import {useRoomDrawingOpen} from '@/features/chatroom/hooks/useRoomDrawing';
import {isViewReported, reportMessageViewed} from '@/lib/messageViewStore';
import type {Message} from '@/models/message';

// Long enough that scrolling past a message doesn't count as seeing it.
const SEEN_AFTER_MS = 500;
const TENTHS = Array.from({length: 11}, (_, tenths) => tenths / 10);

/** Half of the message is visible, or it fills half of the screen if it is too tall for that. */
const isReadable = ({isIntersecting, intersectionRatio, intersectionRect, rootBounds}: IntersectionObserverEntry) =>
    isIntersecting && (intersectionRatio >= 0.5 || intersectionRect.height >= (rootBounds?.height ?? Infinity) / 2);

interface MessageViewReporterProps {
    roomId: number;
    messages: Message[];
    currentUserId: number;
    blockedUserIds: number[];
    viewportRef: RefObject<HTMLDivElement | null>;
}

/**
 * Reports which messages the user has actually had on screen. Renders nothing; it is a component so that
 * opening the drawing board, which covers the messages, doesn't render the whole conversation again.
 */
export function MessageViewReporter({roomId, messages, currentUserId, blockedUserIds, viewportRef}: MessageViewReporterProps) {
    const covered = useRoomDrawingOpen();
    const observerRef = useRef<IntersectionObserver | null>(null);

    useEffect(() => {
        if (covered) return;
        const timers = new Map<Element, ReturnType<typeof setTimeout>>();
        const observer = new IntersectionObserver(entries => entries.forEach(entry => {
            const row = entry.target as HTMLElement;
            if (!isReadable(entry)) {
                clearTimeout(timers.get(row));
                timers.delete(row);
            } else if (!timers.has(row)) {
                timers.set(row, setTimeout(() => {
                    observer.unobserve(row);
                    timers.delete(row);
                    reportMessageViewed(roomId, Number(row.dataset.messageId));
                }, SEEN_AFTER_MS));
            }
        }), {root: viewportRef.current, threshold: TENTHS});
        observerRef.current = observer;
        return () => {
            timers.forEach(clearTimeout);
            observer.disconnect();
            observerRef.current = null;
        };
    }, [roomId, covered, viewportRef]);

    useEffect(() => {
        const observer = observerRef.current;
        if (!observer) return;
        // A blocked user's message is collapsed, so it isn't seen either.
        const unseen = new Set(messages.filter(message => !message.advert && !message.deleted
            && message.senderId !== currentUserId && !blockedUserIds.includes(message.senderId)
            && !isViewReported(message.id)).map(message => message.id));
        viewportRef.current?.querySelectorAll<HTMLElement>('[data-message-id]').forEach(row => {
            // Observing a row that is already observed does nothing.
            if (unseen.has(Number(row.dataset.messageId))) observer.observe(row);
        });
    }, [messages, currentUserId, blockedUserIds, roomId, covered, viewportRef]);

    return null;
}
