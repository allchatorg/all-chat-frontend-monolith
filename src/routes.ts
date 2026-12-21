import {getVipBillingReturn} from '@/features/vip/billingReturn';

export const ROUTES = {
    HOME: '/',
    AUTH: '/auth',
    RESET_PASSWORD: '/reset-password',
    BANNED: '/banned',
    BANNED_APPEAL: '/banned/appeal',
    AD_PREVIEW: '/ad-preview',
    BANS: '/bans',
    APPEALS: '/appeals',
    USERS: '/users',
    REPORTS: '/report-cases',
    AUDIT_LOGS: '/audit-logs',
    STATS: '/stats',
    REGISTER: '/auth?view=register',
    REGISTER_ANONYMOUS: '/auth?view=register-anonymous',
    LOGIN: '/auth?view=login',
    APPLY_MODERATOR: '/moderator-apply',
    PRIVATE_CHAT: '/private',
    SUBSCRIPTIONS: '/settings/subscriptions',
    VIP_RETURN: '/vip/return',
    TERMS: '/terms',
    PRIVACY: '/privacy',
} as const;

export const PUBLIC_ROUTES = [
    ROUTES.AUTH,
    ROUTES.RESET_PASSWORD,
    ROUTES.BANNED,
    ROUTES.AD_PREVIEW,
] as const;

export const PROTECTED_ROUTES = [
    ROUTES.HOME,
    ROUTES.APPLY_MODERATOR,
    ROUTES.SUBSCRIPTIONS,
    ROUTES.VIP_RETURN,
] as const;

export const STAFF_ROUTES = [
    ROUTES.BANS,
    ROUTES.APPEALS,
    ROUTES.USERS,
    ROUTES.REPORTS,
    ROUTES.AUDIT_LOGS,
    ROUTES.STATS,
    ROUTES.PRIVATE_CHAT,
]

// Public legal pages (linked from Stripe). They render without the account,
// verification or chat providers so anyone, crawlers included, can read them.
// Enter and leave them with full page loads (<a> or window.location), not the
// router: a client-side switch remounts the app providers mid-session and
// AuthGuard briefly sees no user and redirects to registration.
export function isLegalRoute(pathname: string) {
    return pathname === ROUTES.TERMS || pathname === ROUTES.PRIVACY;
}

export function isPublicRoute(pathname: string) {
    return PUBLIC_ROUTES.some(route => pathname.startsWith(route));
}

export function isBillingRoute(pathname: string, searchParams?: {get: (key: string) => string | null}) {
    return pathname === ROUTES.SUBSCRIPTIONS || pathname === ROUTES.VIP_RETURN ||
        (pathname === ROUTES.HOME && !!searchParams && getVipBillingReturn(searchParams) !== null);
}

export function isProtectedRoute(pathname: string) {
    if (pathname === ROUTES.HOME || isStaffRoute(pathname)) {
        return true;
    }

    return PROTECTED_ROUTES.filter(route => route !== ROUTES.HOME)
        .some(route => pathname.startsWith(route));
}

export function isStaffRoute(pathname: string) {
    return STAFF_ROUTES.some(route => pathname.startsWith(route));
}

export function isAuthFlowRoute(pathname: string) {
    return pathname.startsWith(ROUTES.AUTH) || pathname.startsWith(ROUTES.RESET_PASSWORD) || pathname.startsWith(ROUTES.BANNED);
}

/**
 * Validates a `redirect` query param used to return the user to where they
 * came from after login/registration. Only same-app absolute paths are
 * allowed ("/…" but not "//host" or full URLs) to prevent open redirects.
 */
export function sanitizeRedirectParam(value: string | null): string | null {
    if (!value || !value.startsWith("/") || value.startsWith("//") || /[\\\u0000-\u0020]/.test(value)) {
        return null;
    }
    return value;
}
