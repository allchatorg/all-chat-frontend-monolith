import type {ReactNode} from 'react';
import {useRouter} from 'next/navigation';
import {Brush} from 'lucide-react';
import {Button} from '@/components/ui/button';
import {FullScreenDialog} from '@/components/ui/full-screen-dialog';
import type {PinnedActionProps} from '@/features/chatroom/components/ChatSectionHeader';
import {setRoomDrawingOpen, useRoomDrawingOpen} from '@/features/chatroom/hooks/useRoomDrawing';
import {DrawingPanel} from '@/features/drawing';
import {useVipDialog} from '@/features/vip/useVipDialog';
import {ROUTES} from '@/routes';
import {useIsMobile} from '@/lib/hooks/useIsMobile';
import {cn} from '@/lib/utils';
import type {ChatRoom} from '@/models/ChatRoom';
import {Role} from '@/models/Role';
import type {User} from '@/models/User';

export function RoomDrawingButton({className, iconClassName, variant}: PinnedActionProps) {
    const open = useRoomDrawingOpen();
    const label = `${open ? 'Close' : 'Open'} drawing board`;
    return (
        <Button
            onClick={() => setRoomDrawingOpen(!open)}
            variant={variant}
            size="sm"
            className={className}
            aria-label={label}
            aria-pressed={open}
            data-state={open ? 'open' : 'closed'}
            title={label}
        >
            <Brush className={iconClassName}/>
        </Button>
    );
}

interface RoomDrawingProps {
    chatRoom: ChatRoom;
    user: User;
    blockedUserIds: number[];
    participationDisabled: boolean;
    messagingBlocked: boolean;
    /** The room's messages. */
    children: ReactNode;
}

/** Shows the room's drawing board where its messages are, or full screen where that would be too small. */
export function RoomDrawing({chatRoom, user, blockedUserIds, participationDisabled, messagingBlocked, children}: RoomDrawingProps) {
    const open = useRoomDrawingOpen();
    const isMobile = useIsMobile();
    const router = useRouter();
    const openVip = useVipDialog();
    const coversMessages = open && !isMobile;

    const viewOnlyNotice = user.role === Role.GUEST ? (
        <Button size="sm" onClick={() => router.push(ROUTES.REGISTER_ANONYMOUS)}>Register or log in to draw</Button>
    ) : chatRoom.isArchived ? 'This room is archived. Drawing is disabled.'
        : participationDisabled ? <Button size="sm" onClick={openVip}>Get VIP to draw here</Button>
            : messagingBlocked ? 'Drawing is paused while messaging is disabled.' : undefined;

    const board = open && (
        <DrawingPanel
            key={`${chatRoom.id}:${user.id}`}
            roomId={chatRoom.id}
            roomName={chatRoom.name}
            userId={user.id}
            hiddenUserIds={blockedUserIds}
            accessKey={[user.role, user.vipActive, chatRoom.vipOnly, chatRoom.isArchived, messagingBlocked].join()}
            viewOnlyNotice={viewOnlyNotice}
            onClose={() => setRoomDrawingOpen(false)}
        />
    );

    return (
        <div className="relative flex min-h-0 flex-1 flex-col">
            {coversMessages && (
                <div className="absolute inset-0 z-10 flex flex-col px-4 pb-4 duration-150 animate-in fade-in-0">{board}</div>
            )}
            {/* Only hidden, so the scroll position and an unsent message are still there afterwards. Not with
                visibility: messages animate every change they inherit, so they would stay behind for a moment. */}
            <div inert={coversMessages} className={cn('flex min-h-0 flex-1 flex-col', coversMessages && 'opacity-0')}>
                {children}
            </div>
            <FullScreenDialog open={open && isMobile} title={`Draw in ${chatRoom.name}`}>{board}</FullScreenDialog>
        </div>
    );
}
