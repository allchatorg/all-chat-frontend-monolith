import {RoomPopulation} from "@/models/roomPopulation";
import {TypingUpdate} from "@/models/TypingUpdate";
import {Message} from "@/models/message";
import {WebSocketMessageType} from "@/models/WebSocketMessageType";
import {BanUserNotification} from "@/models/BanUserNotification";
import {RoleUpdateNotification} from "@/models/RoleUpdate";
import {ReactionUpdateResponse} from "@/models/ReactionUpdateResponse";
import {ReportNotification} from "@/models/ReportNotification";
import {ChatRoom} from "@/models/ChatRoom";
import {MessagingAvailability} from "@/models/MessagingAvailability";
import {PromotedMessageEvent} from "@/models/PromotedMessageEvent";
import {RoomPromotionEvent} from "@/models/RoomPromotionEvent";
import {IdVerificationResultNotification} from "@/models/IdVerificationResultNotification";
import {AppNotification} from "@/models/AppNotification";
import {VipBadgeUpdate} from "@/models/VipBadgeUpdate";
import {MessageViewsUpdate} from "@/models/MessageViewsUpdate";

export type WebSocketMessage =
    | {type: WebSocketMessageType.TYPING_UPDATE; data: TypingUpdate}
    | {
    type: WebSocketMessageType.NEW_MESSAGE;
    chatRoomName: string;
    data: Message;
}
    | {
    type: WebSocketMessageType.POPULARITY_UPDATE;
    chatRoomName: string;
    data: RoomPopulation;
} | {
    type: WebSocketMessageType.BAN_USER;
    data: any;
} | {
    type: WebSocketMessageType.BAN_USER_CHAT_NOTIFICATION;
    data: BanUserNotification;
} | {
    type: WebSocketMessageType.NOTIFICATION;
    data: AppNotification;
} | {
    type: WebSocketMessageType.VIP_BADGE_UPDATED;
    data: VipBadgeUpdate;
} | {
    type: WebSocketMessageType.ROLE_UPDATE_NOTIFICATION;
    data: RoleUpdateNotification;
} | {
    type: WebSocketMessageType.DELETE_MESSAGE;
    chatRoomName: string;
    data: Message;
} | {
    type: WebSocketMessageType.RESTORE_MESSAGE;
    chatRoomName: string;
    data: Message;
} | {
    type: WebSocketMessageType.MESSAGE_REACTION_UPDATE;
    data: ReactionUpdateResponse;
} | {
    type: WebSocketMessageType.MESSAGE_VIEWS_UPDATE;
    data: MessageViewsUpdate;
} | {
    type: WebSocketMessageType.MESSAGE_EDIT;
    data: Message;
} | {
    type: WebSocketMessageType.REPORT_NOTIFICATION;
    data: ReportNotification;
} | {
    type: WebSocketMessageType.CHATROOM_ARCHIVED;
    chatRoomName: string;
    data: ChatRoom;
} | {
    type: WebSocketMessageType.CHATROOM_UNARCHIVED;
    chatRoomName: string;
    data: ChatRoom;
} | {
    type: WebSocketMessageType.MESSAGE_SENDING_AVAILABILITY_UPDATE;
    data: MessagingAvailability;
} | {
    type: WebSocketMessageType.PROMOTED_MESSAGE_UPDATE;
    chatRoomName: string;
    data: PromotedMessageEvent;
} | {
    type: WebSocketMessageType.ROOM_PROMOTION_UPDATE;
    chatRoomName: string;
    data: RoomPromotionEvent;
} | {
    type: WebSocketMessageType.PRIVATE_NEW_MESSAGE;
    chatRoomName: null;
    data: Message;
} | {
    type: WebSocketMessageType.PRIVATE_MESSAGE_EDIT;
    chatRoomName: null;
    data: Message;
} | {
    type: WebSocketMessageType.PRIVATE_MESSAGE_DELETE;
    chatRoomName: null;
    data: Message;
} | {
    type: WebSocketMessageType.ID_VERIFICATION_REQUIRED;
    data: any;
} | {
    type: WebSocketMessageType.ID_VERIFICATION_RESULT;
    data: IdVerificationResultNotification;
}
