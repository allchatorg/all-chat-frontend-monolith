import {useSyncExternalStore} from 'react';

// Kept outside React: the board follows when switching rooms, and only the few components that show
// this state render again when it changes, not the whole chat.
let isOpen = false;
const listeners = new Set<() => void>();

const subscribe = (listener: () => void) => {
    listeners.add(listener);
    return () => { listeners.delete(listener); };
};
const getServerSnapshot = () => false;

export const isRoomDrawingOpen = () => isOpen;

export function setRoomDrawingOpen(next: boolean) {
    isOpen = next;
    listeners.forEach(listener => listener());
}

/** Whether the selected room shows its drawing board in place of its messages. */
export const useRoomDrawingOpen = () => useSyncExternalStore(subscribe, isRoomDrawingOpen, getServerSnapshot);
