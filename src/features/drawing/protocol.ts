import api from '@/lib/api';

// Mirrors the backend's drawing module. Coordinates are counted in numbers, so a point counts twice.

/** The board feels endless: at full size it would take thousands of screens to get this far from its center. */
export const BOARD_RADIUS = 10_000_000;
export const MIN_SIZE = 2;
export const MAX_SIZE = 120;
export const MAX_FRAME_COORDINATES = 512;
export const MAX_STROKES_PER_REQUEST = 50;
export const MAX_DRAWINGS_PER_REQUEST = 100;

// A little under the backend's limits, so people hear about a limit here before the backend enforces it.
export const MAX_STROKE_COORDINATES = 3_600;
/** What one person may have on a board at a time. Paint is length times thickness. */
export const MAX_SHARE: Share = {strokes: 3_900, coordinates: 390_000, paint: 24_000_000};
export const STROKE_LIMITS = [{milliseconds: 60_000, strokes: 240}, {milliseconds: 3_600_000, strokes: 4_500}];

export interface Share {
    strokes: number;
    coordinates: number;
    paint: number;
}

export type DrawingTool = 'BRUSH' | 'LINE' | 'RECTANGLE' | 'ELLIPSE';

export const isFreehand = (tool: DrawingTool) => tool === 'BRUSH';

export interface Stroke {
    id: string;
    userId: number;
    username: string;
    tool: DrawingTool;
    color: string;
    size: number;
    /** Flat x,y pairs, measured from the center of the board. */
    points: number[];
    /** Which drawing it is part of, once it is finished. */
    drawingId?: string;
}

export interface StrokeFrame {
    roomId: number;
    strokeId: string;
    tool: DrawingTool;
    color: string;
    size: number;
    points: number[];
    phase: 'DRAW' | 'END' | 'CANCEL';
    /** Starts a drawing of its own, however close it is to an earlier one. */
    newDrawing: boolean;
}

export interface StrokesRequest {
    roomId: number;
    strokeIds: string[];
}

export interface ViewedRequest {
    roomId: number;
    drawingIds: string[];
}

export type DrawingEvent =
    | {type: 'STROKE'; revision: number; stroke: Stroke}
    /** The joined drawings are part of the stroke's drawing from now on. */
    | {type: 'COMMIT'; revision: number; strokeIds: string[]; drawingId: string; joined: string[]}
    | {type: 'REMOVE'; revision: number; strokeIds: string[]}
    /** Only the drawings with news. */
    | {type: 'VIEWS'; revision: number; viewCounts: Record<string, number>}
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
    /** By drawing. Drawings nobody has seen are left out. */
    viewCounts: Record<string, number>;
}

export const boardTopic = (roomId: number) => `/topic/drawing.${roomId}`;
/** Subscribing here returns this connection's permissions once. */
export const permissionsDestination = (roomId: number) => `/app/drawing.${roomId}`;
export const STROKE_DESTINATION = '/app/drawing.stroke';
export const ERASE_DESTINATION = '/app/drawing.erase';
/** Brings back what this connection erased. */
export const RESTORE_DESTINATION = '/app/drawing.restore';
export const VIEWED_DESTINATION = '/app/drawing.viewed';

export const fetchBoard = async (roomId: number): Promise<BoardSnapshot> =>
    (await api.get<BoardSnapshot>(`/drawing/rooms/${roomId}`)).data;

export const clearBoard = async (roomId: number): Promise<void> => {
    await api.delete(`/drawing/rooms/${roomId}/strokes`);
};

export const removeStrokesBy = async (roomId: number, userId: number): Promise<void> => {
    await api.delete(`/drawing/rooms/${roomId}/users/${userId}/strokes`);
};
