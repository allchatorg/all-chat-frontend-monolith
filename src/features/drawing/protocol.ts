import api from '@/lib/api';

/**
 * Mirrors the backend's drawing module. Coordinates are on this fixed board, whatever its size on screen,
 * so everyone sees the same picture. Its shape is close to that of the chat area.
 */
export const BOARD_WIDTH = 1600;
export const BOARD_HEIGHT = 1340;
export const MIN_SIZE = 2;
export const MAX_SIZE = 120;
/** Strokes may run off the edge of the board until even the thickest one is out of sight. */
export const OVERSCAN = MAX_SIZE / 2;
export const MAX_FRAME_COORDINATES = 512;
/** A little under the backend's limit, so a long stroke is continued instead of cut off. */
export const MAX_STROKE_COORDINATES = 3_600;

export type DrawingTool = 'BRUSH' | 'ERASER' | 'LINE' | 'RECTANGLE' | 'ELLIPSE';

export const isFreehand = (tool: DrawingTool) => tool === 'BRUSH' || tool === 'ERASER';

export interface Stroke {
    id: string;
    userId: number;
    username: string;
    tool: DrawingTool;
    color: string;
    size: number;
    /** Flat x,y pairs. */
    points: number[];
}

export interface StrokeFrame {
    roomId: number;
    strokeId: string;
    tool: DrawingTool;
    color: string;
    size: number;
    points: number[];
    phase: 'DRAW' | 'END' | 'CANCEL';
}

export type DrawingEvent =
    | {type: 'STROKE'; revision: number; stroke: Stroke}
    | {type: 'COMMIT' | 'REMOVE'; revision: number; strokeIds: string[]}
    | {type: 'CLEAR'; revision: number};

export type DrawingMessage = DrawingEvent | {type: 'ACCESS'};

export interface BoardPermissions {
    canView: boolean;
    canDraw: boolean;
    canModerate: boolean;
}

export interface BoardSnapshot {
    revision: number;
    strokes: Stroke[];
    active: Stroke[];
}

export const boardTopic = (roomId: number) => `/topic/drawing.${roomId}`;
/** Subscribing here returns this connection's permissions once. */
export const permissionsDestination = (roomId: number) => `/app/drawing.${roomId}`;
export const STROKE_DESTINATION = '/app/drawing.stroke';
export const UNDO_DESTINATION = '/app/drawing.undo';

export const fetchBoard = async (roomId: number): Promise<BoardSnapshot> =>
    (await api.get<BoardSnapshot>(`/drawing/rooms/${roomId}`)).data;

export const clearBoard = async (roomId: number): Promise<void> => {
    await api.delete(`/drawing/rooms/${roomId}/strokes`);
};

export const removeStrokesBy = async (roomId: number, userId: number): Promise<void> => {
    await api.delete(`/drawing/rooms/${roomId}/users/${userId}/strokes`);
};
