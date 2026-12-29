import type {Client} from '@stomp/stompjs';

/** One live connection. Every reconnect is a new object, even though the client stays the same. */
export interface StompConnection {
    readonly client: Client;
}

let current: StompConnection | null = null;
const listeners = new Set<() => void>();

/**
 * Lets features with their own message types use the app's socket. They must not open another one:
 * the backend treats any closing connection as that user leaving all their rooms.
 */
export function shareStompConnection(client: Client): () => void {
    const connection: StompConnection = {client};
    current = connection;
    listeners.forEach(listener => listener());
    return () => {
        if (current !== connection) return;
        current = null;
        listeners.forEach(listener => listener());
    };
}

export const getStompConnection = () => current;

export function subscribeStompConnection(listener: () => void): () => void {
    listeners.add(listener);
    return () => { listeners.delete(listener); };
}
