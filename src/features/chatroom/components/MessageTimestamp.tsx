import type {ReactNode} from "react";
import {useFormatMessageDate} from "@/lib/hooks/useTimeFormatSetting";
import {cn} from "@/lib/utils";

interface MessageTimestampProps {
    createdAt: string;
    isOwn?: boolean;
    placement?: "below" | "inline";
    timeClassName?: string;
    /** Shown with the time: next to it below the bubble, under it beside the bubble. */
    children?: ReactNode;
}

export const MessageTimestamp = ({createdAt, isOwn = false, placement = "below", timeClassName, children}: MessageTimestampProps) => {
    const {formatMessageDate} = useFormatMessageDate();
    const inline = placement === "inline";

    return (
        <div
            className={cn(
                // One column, so that children appearing later don't take width from the bubble and wrap its text again.
                // It is aligned to the bubble's side, because the time can be much wider than the children.
                inline ? cn("hidden flex-col text-xs italic lg:flex", isOwn ? "items-end pl-2" : "items-start pr-2")
                    : cn("flex w-fit max-w-[70%] items-center gap-2 px-1 pt-0.5 text-[11px] leading-4 lg:hidden",
                        isOwn ? "flex-row-reverse self-end text-right" : "self-start text-left")
            )}
        >
            <time
                dateTime={createdAt}
                className={cn("min-w-0 whitespace-normal tabular-nums text-muted-foreground", timeClassName)}
            >
                {formatMessageDate(createdAt)}
            </time>
            {children}
        </div>
    );
};
