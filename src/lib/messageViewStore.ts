import type {MessageViewsUpdate} from '@/models/MessageViewsUpdate';
import {getStompConnection, subscribeStompConnection} from '@/lib/stompConnection';

const REPORT_DELAY_MS = 2_000;
const MAX_IDS_PER_REPORT = 100; // The server rejects larger reports.
const MAX_LIVE_COUNTS = 5_000;

// Outside Redux: counts in a busy room change every few seconds, and only the small number next to the
// message has to render again, not the conversation.
const liveCounts = new Map<number, number>();
const listeners = new Map<number, Set<() => void>>();

const reported = new Set<number>();
const waitingByRoom = new Map<number, number[]>();
let reportTimer: ReturnType<typeof setTimeout> | undefined;

/** The newest count received since the page loaded, or 0. Messages also arrive with a count of their own. */
export const getLiveViewCount = (messageId: number) => liveCounts.get(messageId) ?? 0;

export function subscribeViewCount(messageId: number, listener: () => void): () => void {
    const messageListeners = listeners.get(messageId) ?? new Set<() => void>();
    messageListeners.add(listener);
    listeners.set(messageId, messageListeners);
    return () => {
        messageListeners.delete(listener);
        if (messageListeners.size === 0) listeners.delete(messageId);
    };
}

export function applyMessageViews({views}: MessageViewsUpdate): void {
    views.forEach(({messageId, viewCount}) => {
        // Set again so that the messages without news for the longest time are the first to go.
        liveCounts.delete(messageId);
        liveCounts.set(messageId, viewCount);
        listeners.get(messageId)?.forEach(listener => listener());
    });
    for (const messageId of liveCounts.keys()) {
        if (liveCounts.size <= MAX_LIVE_COUNTS) break;
        liveCounts.delete(messageId);
    }
}

function sendReports(): void {
    reportTimer = undefined;
    const client = getStompConnection()?.client;
    if (!client?.connected) return; // Sent once the connection is back.
    waitingByRoom.forEach((messageIds, chatRoomId) => {
        for (let start = 0; start < messageIds.length; start += MAX_IDS_PER_REPORT) {
            client.publish({
                destination: '/app/chat.views',
                body: JSON.stringify({chatRoomId, messageIds: messageIds.slice(start, start + MAX_IDS_PER_REPORT)}),
            });
        }
    });
    waitingByRoom.clear();
}

function scheduleReports(): void {
    if (waitingByRoom.size > 0) reportTimer ??= setTimeout(sendReports, REPORT_DELAY_MS);
}

subscribeStompConnection(scheduleReports);

export const isViewReported = (messageId: number) => reported.has(messageId);

/** Tells the server that the current user has seen a message. The server counts every person once. */
export function reportMessageViewed(chatRoomId: number, messageId: number): void {
    if (reported.has(messageId)) return;
    reported.add(messageId);
    waitingByRoom.set(chatRoomId, [...(waitingByRoom.get(chatRoomId) ?? []), messageId]);
    scheduleReports();
}

/** For account changes: the next user has not seen anything yet. */
export function clearMessageViews(): void {
    clearTimeout(reportTimer);
    reportTimer = undefined;
    waitingByRoom.clear();
    reported.clear();
}
