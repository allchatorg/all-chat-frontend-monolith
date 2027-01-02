import {useCallback, useSyncExternalStore} from 'react';
import {Eye} from 'lucide-react';
import {getLiveViewCount, subscribeViewCount} from '@/lib/messageViewStore';
import type {Message} from '@/models/message';

const compactNumber = new Intl.NumberFormat('en', {notation: 'compact', maximumFractionDigits: 1});
const fullNumber = new Intl.NumberFormat('en');

/** How many people other than the sender have seen the message. Shows nothing until someone has. */
export function MessageViewCount({message}: {message: Message}) {
    const subscribe = useCallback((listener: () => void) => subscribeViewCount(message.id, listener), [message.id]);
    const liveCount = useSyncExternalStore(subscribe, () => getLiveViewCount(message.id), () => 0);
    // Views are never taken back, so the higher count is the newer one.
    const count = Math.max(message.viewCount ?? 0, liveCount);
    if (count === 0) return null;

    const label = `Seen by ${fullNumber.format(count)} ${count === 1 ? 'person' : 'people'}`;
    return (
        <span title={label}
              className="inline-flex shrink-0 items-center gap-1 tabular-nums text-foreground/80 dark:text-muted-foreground">
            <Eye aria-hidden="true" className="size-[1.15em]"/>
            <span aria-hidden="true">{compactNumber.format(count)}</span>
            <span className="sr-only">{label}</span>
        </span>
    );
}
