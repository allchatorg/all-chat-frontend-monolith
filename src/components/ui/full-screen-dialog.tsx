"use client";

import type {ReactNode} from 'react';
import * as DialogPrimitive from '@radix-ui/react-dialog';

interface FullScreenDialogProps {
    open: boolean;
    title: string;
    /** Has to contain its own close button: Escape, swipes and clicks elsewhere don't close it. */
    children: ReactNode;
}

/** For work that is easily lost by accident. Opaque from the first frame, so the page never shows through. */
export function FullScreenDialog({open, title, children}: FullScreenDialogProps) {
    return (
        <DialogPrimitive.Root open={open}>
            <DialogPrimitive.Portal>
                <DialogPrimitive.Content
                    aria-describedby={undefined}
                    onEscapeKeyDown={event => event.preventDefault()}
                    onInteractOutside={event => event.preventDefault()}
                    className="fixed inset-0 z-50 flex h-dvh flex-col overscroll-none bg-slate-200 pt-[max(0.75rem,env(safe-area-inset-top))] pr-[max(0.75rem,env(safe-area-inset-right))] pb-[max(0.75rem,env(safe-area-inset-bottom))] pl-[max(0.75rem,env(safe-area-inset-left))] text-foreground outline-none dark:bg-slate-900"
                >
                    <DialogPrimitive.Title className="sr-only">{title}</DialogPrimitive.Title>
                    {children}
                </DialogPrimitive.Content>
            </DialogPrimitive.Portal>
        </DialogPrimitive.Root>
    );
}
