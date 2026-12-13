import { useCallback, useMemo } from "react";
import { StyleSheet, Text, View } from "react-native";
import { useFocusEffect, type Href } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import * as Haptics from "expo-haptics";

import { useAccent } from "../../lib/appearanceStore";
import { api } from "../../lib/plotlist/api";
import { Screen } from "../../components/Screen";
import { Avatar } from "../../components/Avatar";
import { Image } from "expo-image";
import { LinearGradient } from "expo-linear-gradient";
import { resizeTmdbImageUrl } from "../../lib/tmdbImages";
import { LinkPressable } from "../../components/LinkPressable";
import { formatWatchTimeLabel } from "../../lib/format";
import { queryDataUpdatedAt, usePaginatedQuery, useQuery, useQueryState } from "../../lib/plotlist/react";
import { resolveStorageUrl } from "../../lib/storageUrl";
import { TabMountPlaceholder, useDeferredTabMount } from "../../lib/useDeferredTabMount";
import { useIsDesktopWeb } from "../../lib/webLayout";
import type { WatchInsights } from "../../lib/watchInsights";

type MenuItemDef = {
  icon: keyof typeof Ionicons.glyphMap;
  label: string;
  sublabel?: string;
  route: string;
  count?: number;
};

// Use the latest artwork already loaded with the viewer's own stats.
// A missing poster leaves the normal screen background intact.
function ViewingBackdrop({ poster }: { poster: string }) {
  return (
    <View accessible={false} accessibilityElementsHidden aria-hidden style={styles.backdrop}>
      <Image source={{ uri: resizeTmdbImageUrl(poster, "w342") }} accessible={false}
        blurRadius={55} style={StyleSheet.absoluteFill} cachePolicy="memory-disk" />
      <LinearGradient style={StyleSheet.absoluteFill}
        colors={["rgba(13,15,20,0.45)", "rgba(13,15,20,0.78)", "#0D0F14"]} />
    </View>
  );
}

function StatButton({
  label,
  value,
  href,
}: {
  label: string;
  value: number;
  href?: Href;
}) {
  const content = (
    <>
      <Text className="text-lg font-bold tabular-nums text-text-primary">
        {value.toLocaleString()}
      </Text>
      <Text className="mt-0.5 text-center text-[12px] font-medium text-text-secondary">
        {label}
      </Text>
    </>
  );

  if (href) {
    return (
      <LinkPressable
        accessibilityRole="link"
        href={href}
        onPress={() => Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light)}
        className="flex-1 items-center py-3 web:transition-opacity active:opacity-70 hover:opacity-70"
      >
        {content}
      </LinkPressable>
    );
  }
  return <View className="flex-1 items-center py-3">{content}</View>;
}

function MenuRow({ item, isLast }: { item: MenuItemDef; isLast: boolean }) {
  return (
    <LinkPressable
      accessibilityRole="link"
      href={item.route as Href}
      onPress={() => Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light)}
      className={`flex-row items-center gap-4 py-3.5 active:opacity-60 hover:opacity-75 ${
        isLast ? "" : "border-b border-dark-border/60"
      }`}
    >
      <Ionicons name={item.icon} size={22} color="#CBD2DF" accessible={false} />
      <View className="flex-1">
        <Text className="text-[16px] font-semibold text-text-primary">{item.label}</Text>
        {item.sublabel ? (
          <Text className="mt-0.5 text-[13px] text-text-secondary">{item.sublabel}</Text>
        ) : null}
      </View>
      {item.count !== undefined && item.count > 0 ? (
        <Text className="text-[15px] font-medium tabular-nums text-text-secondary">
          {item.count.toLocaleString()}
        </Text>
      ) : null}
      <Ionicons name="chevron-forward" size={15} color="#8993A6" />
    </LinkPressable>
  );
}

export default function ProfileTab() {
  const tabMounted = useDeferredTabMount();
  if (!tabMounted) {
    return <TabMountPlaceholder />;
  }
  return <ProfileTabContent />;
}

function ProfileTabContent() {
  const accent = useAccent();
  const isDesktopWeb = useIsDesktopWeb();
  const me = useQuery(api.users.me);
  const avatarUrl = resolveStorageUrl(me?.avatarStorageId);
  const utcOffsetMinutes = useMemo(() => -new Date().getTimezoneOffset(), []);
  const insightsQuery = useQueryState(
    api.watchStats.getInsights,
    me ? { utcOffsetMinutes } : "skip",
  );
  const insights = insightsQuery.data as WatchInsights | undefined;

  // Streak and totals shift at midnight without any mutation, so refresh the
  // totals when the tab regains focus with a stale payload; the server-side
  // fingerprint makes a no-change refetch nearly free.
  const refetchInsights = insightsQuery.refetch;
  const hasUser = Boolean(me);
  useFocusEffect(
    useCallback(() => {
      if (!hasUser) return;
      const updatedAt = queryDataUpdatedAt(api.watchStats.getInsights, { utcOffsetMinutes });
      if (updatedAt !== null && Date.now() - updatedAt > 15_000) {
        refetchInsights();
      }
    }, [hasUser, refetchInsights, utcOffsetMinutes]),
  );

  // Warm the exact caches behind "View public profile" and the follower /
  // following screens (same query keys) so tapping through renders instantly.
  useQuery(api.users.profile, me?._id ? { userId: me._id } : "skip");
  usePaginatedQuery(
    api.follows.listFollowersDetailed,
    me?._id ? { userId: me._id } : "skip",
    { initialNumItems: 30 },
  );
  usePaginatedQuery(
    api.follows.listFollowingDetailed,
    me?._id ? { userId: me._id } : "skip",
    { initialNumItems: 30 },
  );

  const counts = {
    followers: me?.countsFollowers ?? 0,
    following: me?.countsFollowing ?? 0,
    shows: me?.countsTotalShows ?? 0,
    reviews: me?.countsReviews ?? 0,
    lists: me?.countsLists ?? 0,
    watchlist: me?.countsWatchlist ?? 0,
    watching: me?.countsWatching ?? 0,
    caughtUp: me?.countsCaughtUp ?? 0,
    finished: me?.countsFinished ?? 0,
    completed: me?.countsCompleted ?? 0,
  };

  const displayName = me?.displayName || me?.name || me?.username || null;
  const backdrop = insights?.recentEpisodes?.find((episode) => episode.posterUrl)?.posterUrl;
  const time = insights ? formatWatchTimeLabel(insights.totals.minutes) : null;

  const libraryItems: MenuItemDef[] = [
    {
      icon: "tv-outline",
      label: "My Shows",
      sublabel: `${(counts.watching + counts.caughtUp).toLocaleString()} watching · ${counts.finished.toLocaleString()} finished`,
      route: "/me/watchlist",
      count: counts.shows,
    },
    {
      icon: "bookmark-outline",
      label: "Watchlist",
      route: "/me/watchlist?filter=watchlist",
      count: counts.watchlist,
    },
    {
      icon: "list-outline",
      label: "Lists",
      route: "/me/lists",
      count: counts.lists,
    },
    {
      icon: "heart-outline",
      label: "Favorites",
      route: "/me/favorites",
    },
  ];

  return (
    <Screen scroll hasTabBar backgroundOverlay={backdrop ? <ViewingBackdrop poster={backdrop} /> : undefined}>
      {/* Desktop web has no floating tab bar to clear. */}
      <View className={`px-6 pt-4 ${isDesktopWeb ? "pb-10" : "pb-24"}`}>
        {/* ── Identity ── */}
        <LinkPressable
          accessibilityRole="link"
          href={`/profile/${me?._id ?? ""}`}
          onPress={() => void Haptics.selectionAsync()}
          disabled={!me}
          accessibilityLabel={displayName ? "View public profile of " + displayName : "View public profile"}
          className="items-center pt-3 active:opacity-70 hover:opacity-90"
        >
          <Avatar uri={avatarUrl} label={displayName} size={82} />
          <Text className="mt-3 text-center text-[28px] font-bold tracking-tight text-text-primary">
            {displayName ?? "Loading…"}
          </Text>
          {me?.username && (
            <View className="mt-1 flex-row items-center gap-1">
              <Text className="text-sm font-medium text-text-secondary">@{me.username}</Text>
              <Ionicons name="chevron-forward" size={13} color="#ABB4C5" />
            </View>
          )}
        </LinkPressable>
        {me?.bio ? <Text className="mt-3 text-center text-sm leading-5 text-text-secondary" numberOfLines={3}>{me.bio}</Text> : null}

        <View className="mt-4 flex-row items-start">
          <StatButton label="Followers" value={counts.followers} href={me?._id ? `/followers/${me._id}` : undefined} />
          <StatButton label="Following" value={counts.following} href={me?._id ? `/following/${me._id}` : undefined} />
          <StatButton label="Shows" value={counts.shows} href="/me/watchlist" />
          <StatButton label="Reviews" value={counts.reviews} />
        </View>

        {/* ── Watch stats ── */}
        {insights && insights.totals.episodes > 0 && time ? (
          <LinkPressable accessibilityRole="link" href="/me/stats" onPress={() => void Haptics.selectionAsync()}
            className="mt-4 py-5 active:opacity-70 hover:opacity-75" style={styles.stats}>
            <View className="flex-row items-center justify-between">
              <Text accessibilityRole="header" className="text-[20px] font-bold tracking-tight text-text-primary">Watch stats</Text>
              <Ionicons name="chevron-forward" size={18} color={accent.ramp[400]} />
            </View>
            <View className="mt-3 flex-row flex-wrap items-end justify-between gap-2">
              <View>
                <Text className="text-[30px] font-bold tracking-tight text-brand-300">{time.value}</Text>
                <Text className="mt-0.5 text-[13px] text-text-secondary">All time</Text>
              </View>
              <View className="items-end">
                <Text className="text-[15px] font-semibold text-text-primary">
                  {insights.totals.episodes.toLocaleString()} episodes
                </Text>
                <Text className="mt-1 text-[13px] text-text-secondary">
                  {insights.streaks.current > 0
                    ? `${insights.streaks.current}-day streak`
                    : `${insights.totals.shows.toLocaleString()} shows tracked`}
                </Text>
              </View>
            </View>
          </LinkPressable>
        ) : null}

        {/* ── Library ── */}
        <View className="mt-6">
          <Text accessibilityRole="header" className="mb-1 text-[20px] font-bold tracking-tight text-text-primary">
            Library
          </Text>
          {libraryItems.map(item => <MenuRow key={item.route} item={item} isLast={false} />)}
          <MenuRow item={{ icon: "settings-outline", label: "Settings", route: "/settings" }} isLast />
        </View>
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  backdrop: { height: 355, overflow: "hidden" },
  stats: { borderColor: "#2A2E38", borderTopWidth: StyleSheet.hairlineWidth, borderBottomWidth: StyleSheet.hairlineWidth },
});
