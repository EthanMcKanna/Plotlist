import { useCallback, useState } from "react";
import { Pressable, Text, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useFocusEffect } from "expo-router";
import { DiscoveryFilters } from "../../components/DiscoveryFilters";
import { EmptyState } from "../../components/EmptyState";
import { HorizontalRail } from "../../components/HorizontalRail";
import { LinkPressable } from "../../components/LinkPressable";
import { Poster } from "../../components/Poster";
import { ReadingHeader } from "../../components/ReadingHeader";
import { Screen } from "../../components/Screen";
import { ShimmerBlock } from "../../components/ShowDetailSkeleton";
import { useAccent } from "../../lib/appearanceStore";
import { formatEpisodeCode, formatRelativeDay } from "../../lib/format";
import { guardedPush } from "../../lib/navigation";
import { api } from "../../lib/plotlist/api";
import { queryDataUpdatedAt, useAuth, useQueryState } from "../../lib/plotlist/react";
import { presentProPaywall } from "../../lib/purchases";
import { queryClient } from "../../lib/queryClient";
import { getDayAnchoredWatchedAt } from "../../lib/watchLogDates";
import type { ViewingPeriod, ViewingSeries, WatchInsightsPayload } from "../../lib/watchInsights";

function duration(minutes: number) {
  if (minutes < 60) return minutes + "m";
  return Math.floor(minutes / 60).toLocaleString() + "h" + (minutes % 60 ? " " + minutes % 60 + "m" : "");
}

function Heading({ children }: { children: string }) {
  return <Text accessibilityRole="header" className="mb-3 mt-8 text-[21px] font-bold tracking-tight text-text-primary">{children}</Text>;
}

function Metric({ value, label }: { value: number | string; label: string }) {
  return (
    <View className="min-w-[80px] grow gap-1">
      <Text className="text-[22px] font-bold tabular-nums text-text-primary">{value.toLocaleString()}</Text>
      <Text className="text-[13px] font-medium text-text-secondary">{label}</Text>
    </View>
  );
}

function Timeline({ points, label }: {
  points: { label: string; caption: string; minutes: number; episodes: number }[]; label: string;
}) {
  const accent = useAccent();
  const [focus, setFocus] = useState<number>();
  const current = focus == null ? null : points[focus];
  const max = Math.max(1, ...points.map(p => p.minutes));
  if (!points.length) return null;
  return (
    <View className="mt-5">
      <Text accessibilityLiveRegion="polite" className="mb-2 text-[14px] font-medium text-text-secondary">
        {current ? `${current.caption}  ·  ${duration(current.minutes)}  ·  ${current.episodes} ep` : label}
      </Text>
      <HorizontalRail accessibilityLabel={label} contentContainerStyle={{ flexGrow: 1 }}>
        {points.map((p, i) => (
          <Pressable key={p.caption} accessibilityRole="button"
            accessibilityLabel={`${p.caption}, ${p.minutes} minutes, ${p.episodes} episodes`}
            accessibilityState={{ selected: i === focus }}
            onPress={() => setFocus(i === focus ? undefined : i)}
            className="min-w-[44px] flex-1 items-center justify-end gap-2 py-1 active:opacity-60">
            <View className="h-[80px] w-full items-center justify-end">
              <View style={{ width: "67%", maxWidth: 46, borderRadius: 4,
                height: Math.max(2, 80 * p.minutes / max),
                backgroundColor: !p.minutes ? "#495163" : current && i !== focus ? accent.rgba(400, 0.32) : accent.ramp[400] }} />
            </View>
            <Text className="text-[11px] font-medium text-text-secondary">{p.label}</Text>
          </Pressable>
        ))}
      </HorizontalRail>
    </View>
  );
}

type Side = "left" | "right";
function Comparison({ series }: { series: ViewingSeries[] }) {
  const accent = useAccent();
  const [chosen, setChosen] = useState<Partial<Record<Side, string>>>({});
  const [editing, setEditing] = useState<Side>();
  const [showAll, setShowAll] = useState(false);
  const a = series.find(s => s.showId === chosen.left) ?? series[0];
  const b = series.find(s => s.showId === chosen.right && s !== a) ?? series.find(s => s !== a);
  if (!a) return null;
  const column = (row: ViewingSeries, side: Side) => (
    <View className="flex-1 items-center">
      <LinkPressable href={`/show/${row.showId}`} accessibilityRole="link" accessibilityLabel={"Open " + row.title}
        className="w-full items-center gap-2 active:opacity-70">
        <Poster width={94} uri={row.posterUrl} />
        <Text className="text-center text-[16px] font-bold leading-5 text-text-primary" numberOfLines={3}>{row.title ?? "Unknown show"}</Text>
      </LinkPressable>
      <View className="flex-1" />
      {series.length > 2 && (
        <Pressable accessibilityRole="button" accessibilityLabel={"Replace " + row.title}
          accessibilityState={{ expanded: editing === side }}
          onPress={() => setEditing(editing === side ? undefined : side)}
          className="min-h-[44px] flex-row items-center gap-1 px-3 active:opacity-60">
          <Text className="text-[14px] font-semibold text-brand-400">{editing === side ? "Done" : "Change"}</Text>
          <Ionicons name={editing === side ? "chevron-up" : "chevron-down"} size={13} color={accent.ramp[400]} />
        </Pressable>
      )}
    </View>
  );
  const metrics: [string, (s: ViewingSeries) => string][] = [
    ["Watch time", s => duration(s.minutes)], ["Episodes", s => s.episodes.toLocaleString()],
    ["Days watched", s => s.activeDays.toLocaleString()], ["Per episode", s => duration(s.minutesPerEpisode)],
    ["Per active day", s => s.episodesPerDay + " ep"], ["Share of time", s => (s.share || "<1") + "%"],
  ];
  return (
    <>
      <Heading>{b ? "Compare shows" : "Most watched"}</Heading>
      <View className="flex-row items-stretch gap-4 pb-2">{column(a, "left")}{b && column(b, "right")}</View>
      {editing && b && (
        <HorizontalRail accessibilityLabel="Choose another show" contentContainerStyle={{ gap: 14, paddingBottom: 16 }}>
          {series.filter(s => s !== a && s !== b).map(row => (
            <Pressable key={row.showId} className="w-[82px] gap-1.5 active:opacity-60"
              accessibilityRole="button" accessibilityLabel={"Compare " + row.title}
              onPress={() => { setChosen({ left: a.showId, right: b.showId, [editing]: row.showId }); setEditing(undefined); }}>
              <Poster uri={row.posterUrl} width={82} />
              <Text numberOfLines={2} className="text-xs font-semibold text-text-primary">{row.title}</Text>
            </Pressable>
          ))}
        </HorizontalRail>
      )}
      {metrics.map(([label, show]) => (
        <View key={label} accessible className="min-h-[42px] flex-row items-center gap-2 border-b border-dark-border/60 py-2">
          <Text className="flex-1 text-center text-[15px] font-semibold tabular-nums text-text-primary">{show(a)}</Text>
          <Text className="flex-[1.35] text-center text-[13px] font-medium text-text-secondary">{label}</Text>
          {b && <Text className="flex-1 text-center text-[15px] font-semibold tabular-nums text-text-primary">{show(b)}</Text>}
        </View>
      ))}
      {series.length > 2 && (
        <>
          <Heading>Most watched by time</Heading>
          {series.slice(0, showAll ? series.length : 3).map((row, index) => (
            <LinkPressable key={row.showId} href={`/show/${row.showId}`}
              className="flex-row items-center gap-3 py-2 active:opacity-70">
              <Text className="w-5 text-[14px] font-semibold tabular-nums text-text-tertiary">{index + 1}</Text>
              <Poster width={36} uri={row.posterUrl} />
              <View className="flex-1 gap-1">
                <Text numberOfLines={2} className="text-[15px] font-semibold text-text-primary">{row.title ?? "Unknown show"}</Text>
                <View className="flex-row items-center gap-2">
                  <View className="h-1 flex-1 overflow-hidden rounded-full bg-dark-border">
                    <View className="h-full rounded-full bg-brand-400" style={{ width: `${row.share}%` }} />
                  </View>
                  <Text className="text-[12px] tabular-nums text-text-secondary">{row.share || "<1"}%</Text>
                </View>
              </View>
              <Text className="text-[14px] font-medium tabular-nums text-text-secondary">{duration(row.minutes)}</Text>
            </LinkPressable>
          ))}
          {series.length > 3 && (
            <Pressable accessibilityRole="button" accessibilityState={{ expanded: showAll }}
              onPress={() => setShowAll(!showAll)} className="min-h-[44px] justify-center">
              <Text className="text-[15px] font-semibold text-brand-300">{showAll ? "Show less" : "Show top " + series.length}</Text>
            </Pressable>
          )}
        </>
      )}
    </>
  );
}

function Bars({ rows }: { rows: { name: string; count: number; value: string }[] }) {
  const max = Math.max(1, ...rows.map(r => r.count));
  return <>{rows.map(row => (
    <View key={row.name} className="flex-row items-center gap-3 py-2">
      <Text className="flex-1 text-[14px] font-medium text-text-secondary">{row.name}</Text>
      <View className="h-[5px] flex-1 overflow-hidden rounded-full bg-dark-border">
        <View className="h-full rounded-full bg-brand-400" style={{ width: `${row.count / max * 100}%` }} />
      </View>
      <Text className="text-right text-[14px] font-semibold tabular-nums text-text-primary">{row.value}</Text>
    </View>
  ))}</>;
}

function Unlock() {
  const unlock = async () => {
    const outcome = await presentProPaywall();
    if (outcome === "purchased" || outcome === "restored") await queryClient.invalidateQueries();
    else if (outcome === "unavailable") guardedPush("/settings");
  };
  return (
    <Pressable accessibilityRole="button" onPress={unlock} className="mt-6 gap-1 border-y border-dark-border py-5 active:opacity-70">
      <Text className="text-[17px] font-bold text-text-primary">Compare your all-time favorites</Text>
      <Text className="text-[15px] leading-[21px] text-text-secondary">See your most watched shows, genres and viewing patterns with Plotlist Pro.</Text>
      <Text className="mt-1 font-semibold text-brand-400">Explore Pro</Text>
    </Pressable>
  );
}

const periods = [
  { key: "recent", title: "30 days" }, { key: "year", title: "This year" }, { key: "lifetime", title: "All time" },
];
const libraryLabels = { watching: "Watching", caught_up: "Caught up", finished: "Finished", watchlist: "Watchlist", paused: "Paused", dropped: "Dropped" } as const;

function Report({ stats }: { stats: WatchInsightsPayload }) {
  const accent = useAccent();
  const [key, setKey] = useState(stats.periods?.recent.episodes ? "recent" : stats.yearToDate.episodes ? "year" : "lifetime");
  const all = key === "lifetime";
  const recent = key === "recent";
  const period: ViewingPeriod | undefined = all ? stats.periods?.lifetime : recent ? stats.periods?.recent : stats.periods?.year;
  const totals = period ?? (all ? stats.totals : stats.yearToDate);
  const prior = stats.periods?.previous;
  const delta = prior ? totals.minutes - prior.minutes : 0;
  const genres = period?.genres ?? (all ? stats.topGenres : stats.yearToDate.topGenres);
  const streak = stats.streaks.current;
  const shortDay = (date: string) => new Date(date + "T12:00:00").toLocaleDateString("en-US", { month: "short", day: "numeric" });
  const timeline = recent ? (stats.periods?.intervals ?? []).map(p => ({
    ...p, label: shortDay(p.start), caption: shortDay(p.start) + " – " + shortDay(p.end),
  })) : (all ? stats.monthlyActivity : stats.periods?.yearMonths ?? [])
    .map(m => ({ ...m, caption: m.label + " " + m.key.slice(0, 4) }));
  const binge = period?.biggestBinge ?? (key === "year" ? stats.yearToDate.biggestBinge : null);
  return (
    <>
      <DiscoveryFilters choices={stats.periods ? periods : periods.slice(1)} selected={key} label="Stats period" resetOnReselect={false}
        accent={accent.ramp[400]} onChange={setKey} />
      <View className="px-6 pb-12">
        <Text className="mt-6 text-[14px] font-semibold text-text-secondary">Watch time</Text>
        <Text className="text-[42px] font-extrabold tracking-tight text-text-primary">{duration(totals.minutes)}</Text>
        {recent && prior && (
          <Text className="mt-1 text-[14px] font-medium text-brand-300">
            {delta === 0 ? "Same as the previous 30 days" : duration(Math.abs(delta)) + (delta > 0 ? " more" : " less") + " than the previous 30 days"}
          </Text>
        )}
        <View className="mt-5 flex-row flex-wrap gap-3">
          <Metric label="Episodes" value={totals.episodes} />
          <Metric label="Shows" value={totals.shows} />
          <Metric label="Active days" value={totals.activeDays} />
        </View>
        {!totals.episodes ? <EmptyState title="No episodes in this period" description="Try another time range or mark an episode watched." action={{ label: "Find a show", href: "/search" }} /> : (
          <>
            <Timeline key={key} points={timeline} label={recent ? "Watch time in five-day intervals" : all ? "Last 12 months" : "Watch time by month"} />
            {period && period.estimatedEpisodes > 0 && (
              <Text className="mt-3 text-[13px] text-text-tertiary">Includes estimated runtimes for {period.estimatedEpisodes.toLocaleString()} of {period.episodes.toLocaleString()} episodes.</Text>
            )}
            {all && stats.allTimeLocked ? <Unlock /> : period ? <Comparison key={key} series={period.series} /> : (
              <View className="mt-5">
                {(all ? stats.topShows : stats.yearToDate.topShows).map(s => (
                  <LinkPressable key={s.showId} href={`/show/${s.showId}`} className="min-h-[46px] flex-row items-center gap-3">
                    <Text className="flex-1 font-semibold text-text-primary">{s.title}</Text>
                    <Text className="text-text-secondary">{duration(s.minutes)}</Text>
                  </LinkPressable>
                ))}
              </View>
            )}
            {binge && <LinkPressable href={`/show/${binge.showId}`} className="mt-5 flex-row items-center gap-4">
              <Poster uri={binge.posterUrl} width={52} />
              <View className="flex-1 gap-1">
                <Text className="text-sm font-medium text-text-secondary">Biggest binge</Text>
                <Text className="text-[17px] font-bold text-text-primary">{binge.title}</Text>
                <Text className="text-sm text-text-secondary">{binge.episodes} episodes in {binge.days} {binge.days === 1 ? "day" : "days"}</Text>
              </View>
            </LinkPressable>}
            {!!genres.length && <>
              <Heading>Genres by watch time</Heading>
              <Bars rows={genres.map(g => ({ name: g.label, count: g.minutes, value: duration(g.minutes) }))} />
              <Text className="mt-1 text-xs text-text-tertiary">Shows can appear in more than one genre.</Text>
            </>}
            {all && !stats.allTimeLocked && <>
              <Heading>When you watch</Heading>
              <Bars rows={stats.daypartActivity.map(r => ({ name: r.label, count: r.episodes, value: r.episodes + " ep" }))} />
              <View className="my-2 h-px bg-dark-border" />
              <Bars rows={stats.weekdayActivity.map(r => ({ name: r.label, count: r.episodes, value: r.episodes + " ep" }))} />
              {stats.busiestDay && <Text className="mt-3 text-sm text-text-secondary">Busiest day · {stats.busiestDay.date} · {stats.busiestDay.episodes} episodes</Text>}
            </>}
          </>
        )}
        <View className="mt-8 border-t border-dark-border">
          <Heading>Your library</Heading>
          <View className="mb-4 flex-row flex-wrap gap-4">
            <Metric value={streak} label="Day streak" />
            {stats.streaks.longest > 0 && <Metric value={stats.streaks.longest} label="Longest streak" />}
            {stats.reviews.averageRating != null && <Metric value={stats.reviews.averageRating} label="Avg. rating" />}
          </View>
          <Bars rows={(Object.keys(libraryLabels) as (keyof typeof libraryLabels)[]).filter(s => stats.library[s]).map(s => ({
            name: libraryLabels[s], count: stats.library[s], value: String(stats.library[s]),
          }))} />
          {!!stats.recentEpisodes.length && <Heading>Recently watched</Heading>}
          {stats.recentEpisodes.map(e => (
            <LinkPressable key={e.id} accessibilityRole="link" href={`/show/${e.showId}?openSeason=${e.seasonNumber}&openEpisode=${e.episodeNumber}`} className="flex-row items-center gap-3 border-b border-dark-border/60 py-2">
              <Poster uri={e.posterUrl} width={38} />
              <View className="flex-1 gap-1">
                <Text className="text-[15px] font-semibold text-text-primary">{e.title}</Text>
                <Text className="text-[13px] text-text-secondary">{formatEpisodeCode(e.seasonNumber, e.episodeNumber)} · {formatRelativeDay(getDayAnchoredWatchedAt(e.watchedAt))}</Text>
              </View>
              <Text className="text-sm tabular-nums text-text-secondary">{duration(e.runtimeMinutes)}</Text>
            </LinkPressable>
          ))}
        </View>
      </View>
    </>
  );
}

export default function WatchStatsScreen() {
  const { isAuthenticated, isLoading } = useAuth();
  const utcOffsetMinutes = -new Date().getTimezoneOffset();
  const { data, refetch, isError } = useQueryState(api.watchStats.getInsights, isAuthenticated ? { utcOffsetMinutes } : "skip");
  const stats = data as WatchInsightsPayload | undefined;
  useFocusEffect(useCallback(() => {
    if (!isAuthenticated) return;
    const updated = queryDataUpdatedAt(api.watchStats.getInsights, { utcOffsetMinutes });
    if (updated !== null && Date.now() - updated > 15_000) void refetch();
  }, [isAuthenticated, refetch, utcOffsetMinutes]));
  return (
    <Screen scroll>
      <ReadingHeader title="Watch stats" action={isAuthenticated && !!stats?.yearToDate.episodes && (
        <LinkPressable accessibilityRole="link" accessibilityLabel="Share this year's stats" href="/me/stats-share" className="h-11 w-11 items-center justify-center">
          <Ionicons name="share-outline" color="#DDE4F0" size={23} />
        </LinkPressable>
      )} />
      {isLoading || (isAuthenticated && !stats && !isError) ? (
        <View className="gap-5 px-6 pt-5"><ShimmerBlock width="80%" height={32} /><ShimmerBlock width={180} height={60} /><ShimmerBlock width="100%" height={132} /></View>
      ) : !isAuthenticated ? <EmptyState title="Sign in to see watch stats" action={{ label: "Sign in", href: "/sign-in" }} />
        : stats ? <Report stats={stats} /> : (
          <Pressable onPress={() => refetch()} className="items-center py-8"><Text className="font-semibold text-brand-400">Couldn’t load stats. Try again</Text></Pressable>
        )}
    </Screen>
  );
}
