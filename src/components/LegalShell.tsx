"use client";

import {ReactNode} from "react";
import Image from "next/image";
import Link from "next/link";
import {Footer} from "@/components/Footer";
import {useThemedLogo} from "@/lib/hooks/useThemedLogo";
import {ROUTES} from "@/routes";

/** Chrome for the public legal pages. Must not depend on the store or session. */
export function LegalShell({children}: { children: ReactNode }) {
    const logoSrc = useThemedLogo();

    return (
        <>
            <main className="min-h-0 flex-1 overflow-y-auto px-4 py-6 md:py-10">
                <div className="mx-auto w-full max-w-3xl rounded-xl border bg-card p-2 text-card-foreground md:p-6">
                    <div className="flex flex-col items-center gap-3 pt-4">
                        <a href={ROUTES.HOME} aria-label="Go to allchat">
                            <Image src={logoSrc} alt="allchat" width={120} height={48} priority className="h-12 w-auto"/>
                        </a>
                        <nav aria-label="Legal" className="flex gap-4 text-sm text-muted-foreground">
                            <Link href={ROUTES.TERMS} className="hover:underline">Terms of Service</Link>
                            <Link href={ROUTES.PRIVACY} className="hover:underline">Privacy Policy</Link>
                        </nav>
                    </div>
                    {children}
                </div>
            </main>
            <Footer/>
        </>
    );
}
