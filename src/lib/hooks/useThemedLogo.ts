import {useEffect, useState} from "react";
import {useTheme} from "next-themes";

/**
 * Resolves the brand logo to the theme-specific asset: the light logo in light
 * mode, the dark logo otherwise. Falls back to the dark logo until the theme
 * resolves on the client so server and first client render agree (no hydration
 * mismatch / flicker).
 *
 * Rename the files (_v3, ...) when the artwork changes: next/image and browsers
 * cache by URL and would keep serving the old logo.
 */
export function useThemedLogo(
    lightSrc = "/allchat_light_logo_v2.png",
    darkSrc = "/allchat_dark_logo_v2.png",
): string {
    const {resolvedTheme} = useTheme();
    const [mounted, setMounted] = useState(false);
    useEffect(() => setMounted(true), []);

    return mounted && resolvedTheme === "light" ? lightSrc : darkSrc;
}
