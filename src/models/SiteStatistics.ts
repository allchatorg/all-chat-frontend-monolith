export interface SiteStatistics {
    generatedAt: string;
    presence: {online: number; active: number};
    messages: {total: number; last24h: number};
    uploads: {totalBytes: number; last24hBytes: number; storedBytes: number; storedFiles: number};
    rooms: {publicRooms: number; last24h: number; privateChats: number};
    accounts: {total: number; registered: number; guests: number; last24h: number};
    bans: {bannedUsers: number; issuedLast24h: number};
    // Unique visitors ever seen; since is null until the first visit is recorded.
    visitors: {total: number; last24h: number; since: string | null};
}

export type TrendPeriod = 'WEEK' | 'MONTH' | 'YEAR' | 'ALL';

// A rolling period ending today, or a whole calendar year (per month) or month (per day).
export type TrendQuery = {period: TrendPeriod} | {year: number; month?: number};

export interface TrendTotals {
    messages: number;
    newAccounts: number;
    roomsCreated: number;
    uploadedBytes: number;
    bansIssued: number;
    newVisitors: number;
}

export type TrendMetric = keyof TrendTotals;

export interface TrendPoint extends TrendTotals {
    start: string;
}

export interface SiteTrends {
    // Set for a rolling period; null for a calendar one, which sets year (and month) instead.
    period: TrendPeriod | null;
    year: number | null;
    month: number | null;
    bucket: 'DAY' | 'MONTH';
    zone: string;
    // Earliest day with any recorded activity; null on an empty site.
    firstDay: string | null;
    // A calendar period still running: previous then covers only the same stretch of the period before.
    toDate: boolean;
    current: TrendTotals;
    // Null for ALL, which has no earlier period to compare with.
    previous: TrendTotals | null;
    points: TrendPoint[];
}
