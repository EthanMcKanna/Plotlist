import { useCallback, useMemo, type ReactElement } from "react";
import { Platform, Text, View } from "react-native";
import { Link, useFocusEffect, useRouter, type Href } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import * as Haptics from "expo-haptics";

import { useAccent } from "../../lib/appearanceStore";
import { api } from "../../lib/plotlist/api";
import { Screen } from "../../components/Screen";
import { Avatar } from "../../components/Avatar";
import { GlassPressable, GlassSurface } from "../../components/NativeGlass";
import { LinkPressable } from "../../components/LinkPressable";
import { formatWatchTimeLabel } from "../../lib/format";
import { queryDataUpdatedAt, usePaginatedQuery, useQuery, useQueryState } from "../../lib/plotlist/react";
import { resolveStorageUrl } from "../../lib/storageUrl";
import { TabMountPlaceholder, useDeferredTabMount } from "../../lib/useDeferredTabMount";
import { useIsDesktopWeb } from "../../lib/webLayout";
import type { WatchInsights } from "../../lib/watchInsights";

type MenuItemDef = {
  icon: keyof typeof Ionicons.glyphMap;
  iconBg: string;
  iconColor: string;
  label: string;
  sublabel?: string;
  route: string;
  count?: number;
};

function pressWithHaptic(action: () => void) {
  return () => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    action();
  };
}

// Web-only real-link wrapper for pressables that can't become LinkPressable
// (GlassPressable owns its surface); native renders the child untouched.
function MaybeLink({ href, children }: { href: Href; children: ReactElement }) {
  if (Platform.OS !== "web") {
    return children;
  }
  return (
    <Link href={href} asChild push>
      {children}
    </Link>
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

function StatDivider() {
  return <View className="my-3 w-px self-stretch bg-dark-border" />;
}

function MenuRow({ item, isLast }: { item: MenuItemDef; isLast: boolean }) {
  return (
    <LinkPressable
      href={item.route as Href}
      onPress={() => Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light)}
      className={`flex-row items-center gap-3 px-4 py-3.5 web:transition-colors active:bg-dark-hover hover:bg-dark-hover ${
        isLast ? "" : "border-b border-dark-border"
      }`}
    >
      <View className={`h-9 w-9 items-center justify-center rounded-xl ${item.iconBg}`}>
        <Ionicons name={item.icon} size={17} color={item.iconColor} />
      </View>
      <View className="flex-1">
        <Text className="text-[16px] font-semibold text-text-primary">{item.label}</Text>
        {item.sublabel ? (
          <Text className="mt-0.5 text-[13px] text-text-secondary">{item.sublabel}</Text>
        ) : null}
      </View>
      {item.count !== undefined && item.count > 0 ? (
        <Text className="mr-1 rounded-full bg-dark-elevated px-2 py-1 text-xs font-semibold tabular-nums text-text-secondary">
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
  const router = useRouter();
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
  // card when the tab regains focus with a stale payload; the server-side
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

  const displayName = me?.displayName ?? me?.name ?? null;
  const time = insights ? formatWatchTimeLabel(insights.totals.minutes) : null;

  const libraryItems: MenuItemDef[] = [
    {
      icon: "tv",
      iconBg: "bg-green-500/15",
      iconColor: "#22C55E",
      label: "My Shows",
      sublabel: `${(counts.watching + counts.caughtUp).toLocaleString()} watching · ${counts.finished.toLocaleString()} finished`,
      route: "/me/watchlist",
      count: counts.shows,
    },
    {
      icon: "bookmark",
      iconBg: "bg-brand-500/15",
      iconColor: accent.ramp[400],
      label: "Watchlist",
      route: "/me/watchlist?filter=watchlist",
      count: counts.watchlist,
    },
    {
      icon: "list",
      iconBg: "bg-amber-500/15",
      iconColor: "#F59E0B",
      label: "Lists",
      route: "/me/lists",
      count: counts.lists,
    },
    {
      icon: "heart",
      iconBg: "bg-rose-500/15",
      iconColor: "#FB7185",
      label: "Favorites",
      route: "/me/favorites",
    },
  ];

  return (
    <Screen scroll hasTabBar>
      {/* Desktop web has no floating tab bar to clear. */}
      <View className={`px-6 pt-4 ${isDesktopWeb ? "pb-10" : "pb-24"}`}>
        {/* ── Identity ── */}
        <GlassSurface radius={16} variant="surface" contentStyle={{ padding: 20 }}>
          <LinkPressable
            href={`/profile/${me?._id ?? ""}`}
            onPress={() => Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light)}
            disabled={!me}
            className="flex-row items-center gap-4 web:transition-opacity active:opacity-80 hover:opacity-90"
          >
            <Avatar uri={avatarUrl} label={displayName} size={72} />
            <View className="flex-1">
              <Text className="text-2xl font-extrabold tracking-tight text-text-primary" numberOfLines={1}>
                {displayName ?? "Loading..."}
              </Text>
              <Text className="mt-0.5 text-sm text-text-tertiary" numberOfLines={1}>
                @{me?.username ?? "user"}
              </Text>
              <View className="mt-2 flex-row items-center gap-1">
                <Text className="text-xs font-semibold text-brand-400">
                  View public profile
                </Text>
                <Ionicons name="chevron-forward" size={11} color={accent.ramp[400]} />
              </View>
            </View>
          </LinkPressable>
          {me?.bio ? (
            <Text className="mt-4 text-sm leading-5 text-text-secondary" numberOfLines={3}>
              {me.bio}
            </Text>
          ) : null}
        </GlassSurface>

        {/* ── Social ── */}
        <GlassSurface
          radius={16}
          variant="surface"
          style={{ marginTop: 12 }}
          contentStyle={{ alignItems: "center", flexDirection: "row" }}
        >
          <StatButton
            label="Followers"
            value={counts.followers}
            href={`/followers/${me?._id ?? ""}`}
          />
          <StatDivider />
          <StatButton
            label="Following"
            value={counts.following}
            href={`/following/${me?._id ?? ""}`}
          />
          <StatDivider />
          <StatButton label="Shows" value={counts.shows} />
          <StatDivider />
          <StatButton label="Reviews" value={counts.reviews} />
        </GlassSurface>

        {/* ── Watch stats ── */}
        {insights && insights.totals.episodes > 0 && time ? (
          // On web, Link wraps the glass card in a real <a href> (cmd/middle
          // -click work); native keeps the exact GlassPressable press flow.
          <MaybeLink href="/me/stats">
            <GlassPressable
              onPress={
                Platform.OS === "web"
                  ? undefined
                  : pressWithHaptic(() => router.push("/me/stats"))
              }
              radius={16}
              // Content-layer card: solid tinted surface, no Liquid Glass.
              variant="surface"
              fallbackColor={accent.rgba(500, 0.2)}
              borderColor={accent.rgba(300, 0.28)}
              style={{ marginTop: 12 }}
              contentStyle={{ padding: 18 }}
            >
              <View className="flex-row items-center justify-between">
                <Text className="text-xs font-bold uppercase tracking-widest text-brand-200/80">
                  Watch stats
                </Text>
                <View className="flex-row items-center gap-1">
                  <Text className="text-xs font-semibold text-brand-100">See all</Text>
                  <Ionicons name="chevron-forward" size={13} color="#E0F2FE" />
                </View>
              </View>
              <View className="mt-3 flex-row items-end justify-between">
                <View>
                  <Text className="text-3xl font-black text-white">{time.value}</Text>
                  <Text className="mt-1 text-xs text-brand-100/70">watched all time</Text>
                </View>
                <View className="items-end">
                  <Text className="text-sm font-semibold text-brand-100">
                    {insights.totals.episodes.toLocaleString()} episodes
                  </Text>
                  <Text className="mt-0.5 text-xs text-brand-100/70">
                    {insights.streaks.current > 0
                      ? `${insights.streaks.current}-day streak`
                      : `${insights.totals.shows.toLocaleString()} shows tracked`}
                  </Text>
                </View>
              </View>
            </GlassPressable>
          </MaybeLink>
        ) : null}

        {/* ── Library ── */}
        <View className="mt-8">
          <Text className="mb-2 text-xs font-bold uppercase tracking-widest text-text-tertiary">
            Library
          </Text>
          <GlassSurface radius={16} variant="surface">
            {libraryItems.map((item, index) => (
              <MenuRow
                key={item.route}
                item={item}
                isLast={index === libraryItems.length - 1}
              />
            ))}
          </GlassSurface>
        </View>

        {/* ── Account ── */}
        <View className="mt-6">
          <GlassSurface radius={16} variant="surface">
            <MenuRow
              item={{
                icon: "settings-outline",
                iconBg: "bg-dark-elevated",
                iconColor: "#9BA1B0",
                label: "Settings",
                route: "/settings",
              }}
              isLast
            />
          </GlassSurface>
        </View>
      </View>
    </Screen>
  );
}
