"use client";

import {ThemeProvider} from "./ThemeProvider";

import {ReactNode} from "react";
import {usePathname} from "next/navigation";
import {isLegalRoute} from "@/routes";
import {Provider} from "react-redux";
import {persistor, store} from "@/redux/store";
import {DialogProvider} from "./DialogProvider";
import {MediaOverlayProvider} from "./MediaOverlayProvider";
import {PersistGate} from "redux-persist/integration/react";
import {VerificationBlockingOverlay} from "@/components/VerificationBlockingOverlay";
import {SplashOffline} from "@/components/SplashOffline";
import {RadioProvider} from "./RadioProvider";

export function AppProviders({children}: { children: ReactNode }) {
    const pathname = usePathname();

    // PersistGate and the verification overlay would keep the legal text out of
    // the server-rendered HTML and block restricted visitors from reading it.
    if (isLegalRoute(pathname)) {
        return (
            <ThemeProvider attribute="class" defaultTheme="system" enableSystem disableTransitionOnChange>
                {children}
            </ThemeProvider>
        );
    }

    return (
        <Provider store={store}>
            <PersistGate persistor={persistor}>
                <ThemeProvider
                    attribute="class"
                    defaultTheme="system"
                    enableSystem
                    disableTransitionOnChange
                >
                    <RadioProvider>
                        <MediaOverlayProvider>
                            <DialogProvider>
                                <VerificationBlockingOverlay>
                                    <SplashOffline/>
                                    {children}
                                </VerificationBlockingOverlay>
                            </DialogProvider>
                        </MediaOverlayProvider>
                    </RadioProvider>
                </ThemeProvider>
            </PersistGate>
        </Provider>
    );
}
