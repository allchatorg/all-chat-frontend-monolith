'use client';

import {ReactNode, useEffect, useRef} from 'react';
import {useAttachmentHook} from "@/lib/hooks/useAttachmentHook";
import {useUser} from "@/lib/hooks/useUser";
import {useHeartbeat} from "@/lib/hooks/useHeartbeat";
import {useIpDetails} from "@/lib/hooks/useIpDetails";
import {useIsMobile} from "@/lib/hooks/useIsMobile";
import {useDispatch, useSelector} from "react-redux";
import {useTheme} from "next-themes";
import {AppDispatch, RootState} from "@/redux/store";
import {setActiveLeftSidebar, setActiveRightSidebar} from "@/redux/settings/settingsSlice";
import {selectActiveLeftPanel, selectActiveRightPanel} from "@/redux/settings/settingsSelector";
import {fetchMessagingAvailabilityThunk} from "@/redux/messagingAvailability/messagingAvailabilityThunk";


export default function AppInitializer({children}: { children: ReactNode }) {
    const dispatch = useDispatch<AppDispatch>();
    const isMobile = useIsMobile();
    const showAppBackground = useSelector((state: RootState) => state.settings.showAppBackground !== false);
    const {resolvedTheme} = useTheme();
    const activeLeftPanel = useSelector(selectActiveLeftPanel);
    const activeRightPanel = useSelector(selectActiveRightPanel);
    const panelsRef = useRef({left: activeLeftPanel, right: activeRightPanel});
    panelsRef.current = {left: activeLeftPanel, right: activeRightPanel};
    const desktopPanelsRef = useRef<typeof panelsRef.current | null>(null);

    useIpDetails();
    const {user} = useUser();
    useAttachmentHook();
    // STOMP lives in <StompBridge/> (AppShell) so /portal routes stay connected.
    useHeartbeat();

    useEffect(() => {
        if (user?.id) {
            dispatch(fetchMessagingAvailabilityThunk());
        }
    }, [user?.id, dispatch]);

    useEffect(() => {
        if (isMobile) {
            desktopPanelsRef.current = panelsRef.current;
            dispatch(setActiveRightSidebar(null));
            dispatch(setActiveLeftSidebar(null));
            return;
        }

        // Back on desktop: reopen what was open before, unless a sheet was opened while narrow.
        const desktopPanels = desktopPanelsRef.current;
        if (!desktopPanels) return;
        desktopPanelsRef.current = null;
        if (!panelsRef.current.left) dispatch(setActiveLeftSidebar(desktopPanels.left));
        if (!panelsRef.current.right) dispatch(setActiveRightSidebar(desktopPanels.right));
    }, [isMobile, dispatch]);

    useEffect(() => {
        if (showAppBackground) {
            document.body.removeAttribute("data-app-background");
            return;
        }

        document.body.dataset.appBackground = "hidden";
    }, [showAppBackground]);

    useEffect(() => {
        // Light icon in light mode (with or without the background); dark icon
        // otherwise, including before the theme resolves.
        const href = resolvedTheme === "light" ? "/icon_light.png?v=2" : "/icon_dark.png?v=2";

        let link = document.querySelector<HTMLLinkElement>('link[rel="icon"]');
        if (!link) {
            link = document.createElement("link");
            link.rel = "icon";
            link.type = "image/png";
            document.head.appendChild(link);
        }
        if (link.getAttribute("href") !== href) {
            link.href = href;
        }
    }, [resolvedTheme]);

    return <>
        {children}
    </>;
}
