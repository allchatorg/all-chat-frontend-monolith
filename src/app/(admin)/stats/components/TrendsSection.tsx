"use client"

import {useEffect, useState} from "react";
import {Bar, BarChart, CartesianGrid, XAxis} from "recharts";
import {ChevronLeft, ChevronRight, Minus, TrendingDown, TrendingUp} from "lucide-react";
import {Card, CardContent, CardDescription, CardHeader, CardTitle} from "@/components/ui/card";
import {ChartConfig, ChartContainer, ChartTooltip, ChartTooltipContent} from "@/components/ui/chart";
import {Tabs, TabsList, TabsTrigger} from "@/components/ui/tabs";
import {Select, SelectContent, SelectItem, SelectTrigger, SelectValue} from "@/components/ui/select";
import {Skeleton} from "@/components/ui/skeleton";
import {Button} from "@/components/ui/button";
import {getSiteTrends} from "@/api/admin/adminAPI";
import {SiteTrends, TrendMetric, TrendPeriod, TrendQuery} from "@/models/SiteStatistics";
import {cn, formatFileSize} from "@/lib/utils";

const count = (value: number) => value.toLocaleString();

const METRICS: Record<TrendMetric, {label: string; color: string; format: (value: number) => string}> = {
    newVisitors: {label: "New visitors", color: "hsl(var(--chart-6))", format: count},
    messages: {label: "Messages", color: "hsl(var(--chart-1))", format: count},
    newAccounts: {label: "New accounts", color: "hsl(var(--chart-2))", format: count},
    roomsCreated: {label: "Rooms created", color: "hsl(var(--chart-3))", format: count},
    uploadedBytes: {label: "Uploads", color: "hsl(var(--chart-4))", format: formatFileSize},
    bansIssued: {label: "Bans issued", color: "hsl(var(--chart-5))", format: count},
};

const PERIODS: {value: TrendPeriod; label: string; description: string}[] = [
    {value: "WEEK", label: "Week", description: "Last 7 days, compared with the 7 days before"},
    {value: "MONTH", label: "Month", description: "Last 30 days, compared with the 30 days before"},
    {value: "YEAR", label: "Year", description: "Last 12 months, compared with the 12 months before"},
    {value: "ALL", label: "All time", description: "Everything recorded"},
];

const MONTH_NAMES = Array.from({length: 12}, (_, index) =>
    new Date(2000, index, 1).toLocaleDateString("en-US", {month: "long"}));

const WHOLE_YEAR = "all";

// What the card shows: a rolling period ending today, or a whole calendar year or month from history.
type View =
    | {kind: "preset"; period: TrendPeriod}
    | {kind: "year"; year: number}
    | {kind: "month"; year: number; month: number};

type YearMonth = {year: number; month: number};

const toQuery = (view: View): TrendQuery =>
    view.kind === "preset" ? {period: view.period}
        : view.kind === "year" ? {year: view.year}
            : {year: view.year, month: view.month};

const viewKey = (view: View) =>
    view.kind === "preset" ? `p:${view.period}` : view.kind === "year" ? `y:${view.year}` : `m:${view.year}-${view.month}`;

const responseKey = (trends: SiteTrends) =>
    trends.period ? `p:${trends.period}` : trends.month ? `m:${trends.year}-${trends.month}` : `y:${trends.year}`;

// Months counted from year 0, so stepping and comparing months is plain arithmetic.
const monthIndex = ({year, month}: YearMonth) => year * 12 + month - 1;
const fromMonthIndex = (index: number): YearMonth => ({year: Math.floor(index / 12), month: index % 12 + 1});
const monthName = ({year, month}: YearMonth) => `${MONTH_NAMES[month - 1]} ${year}`;

// The current month where the server counts days, so history never offers a month the server hasn't reached.
function currentMonth(zone?: string): YearMonth {
    let parts: Intl.DateTimeFormatPart[];
    try {
        parts = new Intl.DateTimeFormat("en-US", {timeZone: zone, year: "numeric", month: "numeric"}).formatToParts(new Date());
    } catch {
        parts = new Intl.DateTimeFormat("en-US", {year: "numeric", month: "numeric"}).formatToParts(new Date());
    }
    const part = (type: string) => Number(parts.find(item => item.type === type)!.value);
    return {year: part("year"), month: part("month")};
}

// Bucket starts arrive as plain dates; noon keeps them on the same day in every timezone.
// Axis ticks use the short month form ("Jun '26") so all twelve months of a year fit.
const formatBucket = (value: string, bucket: SiteTrends["bucket"], short = false) => {
    const date = new Date(`${value}T12:00:00`);
    if (bucket === "DAY") return date.toLocaleDateString("en-US", {month: "short", day: "numeric"});
    return short
        ? `${date.toLocaleDateString("en-US", {month: "short"})} '${String(date.getFullYear()).slice(2)}`
        : date.toLocaleDateString("en-US", {month: "short", year: "numeric"});
};

function describe(view: View, trends: SiteTrends | null) {
    if (view.kind === "preset") {
        return view.period === "ALL" && trends?.points.length
            ? `Everything since ${formatBucket(trends.points[0].start, trends.bucket)}`
            : PERIODS.find(option => option.value === view.period)!.description;
    }
    const toDate = trends?.toDate ?? false;
    if (view.kind === "year") {
        return toDate
            ? `${view.year} so far, compared with the same months of ${view.year - 1}`
            : `${view.year}, compared with ${view.year - 1}`;
    }
    const previous = monthName(fromMonthIndex(monthIndex(view) - 1));
    return toDate
        ? `${monthName(view)} so far, compared with the same days of ${previous}`
        : `${monthName(view)}, compared with ${previous}`;
}

function Change({current, previous, format}: {current: number; previous: number; format: (value: number) => string}) {
    if (current === previous) {
        return <span className="flex items-center gap-1"><Minus className="h-3.5 w-3.5"/>No change</span>;
    }
    const Icon = current > previous ? TrendingUp : TrendingDown;
    const percent = Math.round(Math.abs(current - previous) / previous * 100);
    const change = previous === 0 ? "Up from 0" : `${current > previous ? "+" : "−"}${percent || "<1"}%`;
    return (
        <span className="flex items-center gap-1">
            <Icon className="h-3.5 w-3.5 shrink-0"/>
            <span className="font-medium text-foreground">{change}</span>
            {previous > 0 && <span className="truncate">(was {format(previous)})</span>}
        </span>
    );
}

interface HistoryPickerProps {
    view: View;
    earliest: YearMonth;
    latest: YearMonth;
    onChange: (view: View) => void;
}

/** Pick any calendar year or month from the first recorded activity up to now, or step through them. */
function HistoryPicker({view, earliest, latest, onChange}: HistoryPickerProps) {
    const years = Array.from({length: latest.year - earliest.year + 1}, (_, index) => latest.year - index);
    const year = view.kind === "preset" ? latest.year : view.year;
    const inRange = (month: YearMonth) =>
        monthIndex(month) >= monthIndex(earliest) && monthIndex(month) <= monthIndex(latest);

    const step = (delta: number) => {
        if (view.kind === "year") onChange({kind: "year", year: view.year + delta});
        if (view.kind === "month") onChange({kind: "month", ...fromMonthIndex(monthIndex(view) + delta)});
    };
    const canStepBack = view.kind === "year" ? view.year > earliest.year
        : view.kind === "month" && monthIndex(view) > monthIndex(earliest);
    const canStepForward = view.kind === "year" ? view.year < latest.year
        : view.kind === "month" && monthIndex(view) < monthIndex(latest);
    const unit = view.kind === "month" ? "month" : "year";

    const pickYear = (value: string) => {
        const picked = Number(value);
        // Keep the month when it exists in the picked year, so "March 2025 → 2024" lands on March 2024.
        if (view.kind === "month" && inRange({year: picked, month: view.month})) {
            onChange({kind: "month", year: picked, month: view.month});
        } else {
            onChange({kind: "year", year: picked});
        }
    };
    const pickMonth = (value: string) => onChange(value === WHOLE_YEAR
        ? {kind: "year", year}
        : {kind: "month", year, month: Number(value)});

    return (
        <div className="flex items-center gap-1">
            <Button variant="ghost" size="icon" className="h-9 w-9 shrink-0" disabled={view.kind === "preset" || !canStepBack}
                    onClick={() => step(-1)} aria-label={`Previous ${unit}`}>
                <ChevronLeft className="h-4 w-4"/>
            </Button>
            <Select value={view.kind === "preset" ? "" : String(view.year)} onValueChange={pickYear}>
                <SelectTrigger className="h-9 w-[92px]" aria-label="Year">
                    <SelectValue placeholder="Year"/>
                </SelectTrigger>
                <SelectContent>
                    {years.map(option => <SelectItem key={option} value={String(option)}>{option}</SelectItem>)}
                </SelectContent>
            </Select>
            <Select value={view.kind === "month" ? String(view.month) : view.kind === "year" ? WHOLE_YEAR : ""}
                    onValueChange={pickMonth}>
                <SelectTrigger className="h-9 w-[132px]" aria-label="Month">
                    <SelectValue placeholder="Month"/>
                </SelectTrigger>
                <SelectContent>
                    <SelectItem value={WHOLE_YEAR}>Whole year</SelectItem>
                    {MONTH_NAMES.map((name, index) => (
                        <SelectItem key={name} value={String(index + 1)} disabled={!inRange({year, month: index + 1})}>
                            {name}
                        </SelectItem>
                    ))}
                </SelectContent>
            </Select>
            <Button variant="ghost" size="icon" className="h-9 w-9 shrink-0" disabled={view.kind === "preset" || !canStepForward}
                    onClick={() => step(1)} aria-label={`Next ${unit}`}>
                <ChevronRight className="h-4 w-4"/>
            </Button>
        </div>
    );
}

interface TrendsSectionProps {
    refreshToken: number;
}

export function TrendsSection({refreshToken}: TrendsSectionProps) {
    const [view, setView] = useState<View>({kind: "preset", period: "MONTH"});
    const [metric, setMetric] = useState<TrendMetric>("newVisitors");
    const [trends, setTrends] = useState<SiteTrends | null>(null);
    const [error, setError] = useState(false);
    const [attempt, setAttempt] = useState(0);
    const key = viewKey(view);

    useEffect(() => {
        // Ignore answers for a view the user has already switched away from.
        let ignore = false;
        setError(false);
        getSiteTrends(toQuery(view))
            .then(data => !ignore && setTrends(data))
            .catch(() => !ignore && setError(true));
        return () => {
            ignore = true;
        };
    }, [view, refreshToken, attempt]);

    // History bounds come from the last answer of any view, so the picker stays usable while the next one loads.
    const latest = currentMonth(trends?.zone);
    const firstDay = trends?.firstDay;
    const earliest = firstDay
        ? {year: Number(firstDay.slice(0, 4)), month: Number(firstDay.slice(5, 7))}
        : latest;

    const ready = trends && responseKey(trends) === key ? trends : null;
    const {label, color, format} = METRICS[metric];
    const chartConfig = {[metric]: {label, color}} satisfies ChartConfig;
    const hasActivity = ready?.points.some(point => point[metric] > 0);
    // Monthly bars open that month day by day.
    const drillable = ready?.bucket === "MONTH";
    const openMonth = (start?: string) => {
        if (!start) return;
        setView({kind: "month", year: Number(start.slice(0, 4)), month: Number(start.slice(5, 7))});
    };

    return (
        <Card>
            <CardHeader className="flex flex-col gap-3 space-y-0 p-4 sm:p-6 lg:flex-row lg:items-start lg:justify-between">
                <div className="space-y-1.5">
                    <CardTitle className="text-lg sm:text-xl">Trends</CardTitle>
                    <CardDescription>
                        {describe(view, ready)}
                        {ready && ` · per ${ready.bucket === "DAY" ? "day" : "month"} · ${ready.zone}`}
                    </CardDescription>
                </div>
                <div className="flex flex-wrap items-center gap-2 lg:justify-end">
                    <Tabs value={view.kind === "preset" ? view.period : ""}
                          onValueChange={value => setView({kind: "preset", period: value as TrendPeriod})}>
                        <TabsList>
                            {PERIODS.map(option => (
                                <TabsTrigger key={option.value} value={option.value}>{option.label}</TabsTrigger>
                            ))}
                        </TabsList>
                    </Tabs>
                    <HistoryPicker view={view} earliest={earliest} latest={latest} onChange={setView}/>
                </div>
            </CardHeader>
            <CardContent className="space-y-4 px-2 pb-4 sm:px-6 sm:pb-6">
                {error && !ready ? (
                    <div className="flex h-[360px] flex-col items-center justify-center gap-3 text-sm text-muted-foreground">
                        Trends could not be loaded.
                        <Button size="sm" variant="outline" onClick={() => setAttempt(value => value + 1)}>Retry</Button>
                    </div>
                ) : !ready ? (
                    <>
                        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-6">
                            {Array.from({length: 6}, (_, index) => <Skeleton key={index} className="h-24 rounded-lg"/>)}
                        </div>
                        <Skeleton className="h-[260px] w-full"/>
                    </>
                ) : (
                    <>
                        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-6">
                            {(Object.keys(METRICS) as TrendMetric[]).map(item => (
                                <button key={item} type="button" onClick={() => setMetric(item)} aria-pressed={metric === item}
                                        className={cn("rounded-lg border p-3 text-left transition-colors hover:bg-accent",
                                            metric === item && "border-primary bg-accent")}>
                                    <span className="flex items-center gap-2 text-sm text-muted-foreground">
                                        <span className="size-2.5 shrink-0 rounded-[2px]" style={{backgroundColor: METRICS[item].color}}/>
                                        {METRICS[item].label}
                                    </span>
                                    <span className="mt-1 block text-xl font-semibold tabular-nums sm:text-2xl">
                                        {METRICS[item].format(ready.current[item])}
                                    </span>
                                    <span className="mt-1 block text-xs text-muted-foreground">
                                        {ready.previous
                                            ? <Change current={ready.current[item]} previous={ready.previous[item]} format={METRICS[item].format}/>
                                            : "Total for all time"}
                                    </span>
                                </button>
                            ))}
                        </div>
                        {!hasActivity ? (
                            <div className="flex h-[260px] items-center justify-center text-sm text-muted-foreground">
                                No {label.toLowerCase()} in this period yet.
                            </div>
                        ) : (
                            <div className="space-y-2">
                                <ChartContainer config={chartConfig} className="aspect-auto h-[260px] w-full"
                                                aria-label={`${label} per ${ready.bucket === "DAY" ? "day" : "month"}`}>
                                    <BarChart data={ready.points} accessibilityLayer margin={{top: 12}}>
                                        <CartesianGrid vertical={false}/>
                                        <XAxis dataKey="start" tickLine={false} axisLine={false} tickMargin={8} minTickGap={24}
                                               interval="equidistantPreserveStart"
                                               tickFormatter={value => formatBucket(value, ready.bucket, true)}/>
                                        <ChartTooltip cursor={drillable ? {fill: "hsl(var(--muted))"} : false} content={
                                            <ChartTooltipContent labelFormatter={value => formatBucket(String(value), ready.bucket)}
                                                                 formatter={value => (
                                                <>
                                                    <span className="size-2.5 shrink-0 rounded-[2px]" style={{backgroundColor: color}}/>
                                                    <span className="flex flex-1 items-center justify-between gap-4 leading-none">
                                                        <span className="text-muted-foreground">{label}</span>
                                                        <span className="font-mono font-medium tabular-nums">{format(Number(value))}</span>
                                                    </span>
                                                </>
                                            )}/>
                                        }/>
                                        <Bar dataKey={metric} fill={`var(--color-${metric})`} radius={4}
                                             className={cn(drillable && "cursor-pointer")}
                                             onClick={drillable
                                                 ? (data: unknown) => openMonth((data as {payload?: {start?: string}}).payload?.start)
                                                 : undefined}/>
                                    </BarChart>
                                </ChartContainer>
                                {drillable && (
                                    <p className="text-center text-xs text-muted-foreground">
                                        Click a month to see it day by day.
                                    </p>
                                )}
                            </div>
                        )}
                    </>
                )}
            </CardContent>
        </Card>
    );
}
