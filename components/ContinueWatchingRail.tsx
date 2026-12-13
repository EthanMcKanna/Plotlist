import { memo, useCallback, useRef } from "react";
import {
  Platform,
  Pressable,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from "react-native";
import { Image } from "expo-image";
import { LinearGradient } from "expo-linear-gradient";
import { Ionicons } from "@expo/vector-icons";
import * as Haptics from "expo-haptics";
import Animated, { FadeInRight } from "react-native-reanimated";

import type { Id } from "../lib/plotlist/types";
import { useMutation, useQuery } from "../lib/plotlist/react";
import { api } from "../lib/plotlist/api";
import { useAccent } from "../lib/appearanceStore";
import { formatAirDay } from "../lib/format";
import { guardedPush } from "../lib/navigation";
import { buildEpisodeDeepLinkParams } from "../lib/episodeDeepLink";
import { optimisticMarkEpisodeWatched } from "../lib/episodeProgressOptimistic";
import type { EpisodeSeasonSummary } from "../lib/episodeProgressState";
import type { ContinueQueuedEpisode } from "../lib/continueEpisodeQueue";
import {
  applyHeldContinueOrder,
  isContinueRailEligible,
  isContinueWatchingFreshRelease,
  rankContinueWatchingItems,
} from "../lib/continueWatchingOrder";
import { getUpNextQueryArgs } from "../lib/upNextQueryArgs";
import { HomeArtworkFallback } from "./HomeArtworkFallback";
import { HomeSpotlight, SPOTLIGHT_LIMIT, SpotlightSkeleton, type Spotlight } from "./HomeSpotlight";
import { getHomeSectionHeaderAccessibilityLabel, getSectionHeadingWebProps, HomeSectionHeader } from "./HomeSectionHeader";
import { HorizontalRail } from "./HorizontalRail";
import { LinkPressable } from "./LinkPressable";
import { RailSkeleton } from "./RailSkeleton";

export type ContinueWatchingItem = {
  showId: Id<"shows">;
  show: {
    _id?: string | null;
    showId?: string | null;
    externalSource?: string | null;
    externalId?: string | null;
    title: string;
    posterUrl?: string | null;
    backdropUrl?: string | null;
  };
  totalWatched: number;
  totalEpisodes?: number;
  progressPct?: number;
  nextSeasonNumber?: number;
  nextEpisodeNumber?: number;
  nextAirDate?: number | null;
  nextReleaseDate?: number | null;
  nextEpisodeReleasedToday?: boolean;
  nextEpisodeStillUrl?: string | null;
  nextEpisodeName?: string | null;
  nextEpisodeOverview?: string | null;
  nextEpisodeRuntime?: number | null;
  lastWatchedAt?: number | null;
  isUpcoming?: boolean;
  isCaughtUp?: boolean;
  optimisticCaughtUp?: boolean;
  seasons?: EpisodeSeasonSummary[];
  /** Server ranking moment; see lib/continueWatchingOrder. */
  sortTimestamp?: number;
  /** The next few episodes after the pointer, for instant mark-watched repaints. */
  nextEpisodes?: ContinueQueuedEpisode[];
};

type ContinueWatchingRailProps = {
  items?: ContinueWatchingItem[] | null;
  /**
   * Pre-ranked active items (home.tsx already memoizes these for its preview
   * keys); derived from `items` when omitted.
   */
  activeItems?: ContinueWatchingItem[];
  hideWhenEmpty?: boolean;
  spotlight?: { fallback: Spotlight[]; loading: boolean };
  index?: number;
  /**
   * Bumped by the screen whenever the rail may re-rank (tab focus,
   * pull-to-refresh, app foreground). Between bumps, an order the user has
   * acted on is held so cards never move under their finger.
   */
  orderEpoch?: number;
};

const CARD_GAP = 14;
const ENABLE_ENTRY_ANIMATIONS = Platform.OS !== "web";
export const CONTINUE_WATCHING_MARK_WATCHED_TOUCH_TARGET = 44;

// Continue watching leads the home surface, so its cards run near-full-bleed
// banners — episode stills (16:9 art) are reserved for this rail. Sized off
// the window so a slice of the next card always peeks in.
export function getContinueWatchingCardMetrics(windowWidth: number) {
  const cardWidth = Math.round(Math.min(Math.max(windowWidth - 80, 260), 360));
  return {
    cardWidth,
    cardHeight: Math.round(cardWidth * 0.6),
    gap: CARD_GAP,
  };
}

export function getContinueWatchingSubtitle(item: {
  isUpcoming?: boolean;
  nextAirDate?: number | null;
  totalEpisodes?: number;
  totalWatched?: number;
  isCaughtUp?: boolean;
}) {
  const totalEpisodes = item.totalEpisodes ?? 0;
  const watchedCount = item.totalWatched ?? 0;
  if (item.isUpcoming) {
    return item.nextAirDate ? `Airs ${formatAirDay(item.nextAirDate)}` : "Coming soon";
  }
  if (isContinueWatchingComplete(item)) {
    return "All caught up";
  }
  if (totalEpisodes > 0) {
    return `Episode ${Math.min(watchedCount + 1, totalEpisodes)} of ${totalEpisodes}`;
  }
  if (watchedCount > 0) return `${watchedCount} watched`;
  return "Ready to start";
}

export function formatContinueWatchingRuntime(runtime?: number | null) {
  if (typeof runtime !== "number" || !Number.isFinite(runtime) || runtime <= 0) {
    return null;
  }
  const minutes = Math.round(runtime);
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return rest > 0 ? `${hours}h ${rest}m` : `${hours}h`;
}

// The bold first line of the card's meta block: the actual next-episode
// title when we have it, a plain pointer when we don't.
export function getContinueWatchingEpisodeTitle(item: {
  isUpcoming?: boolean;
  isCaughtUp?: boolean;
  totalEpisodes?: number;
  totalWatched?: number;
  nextEpisodeName?: string | null;
  nextEpisodeNumber?: number;
}) {
  if (isContinueWatchingComplete(item)) {
    return "All caught up";
  }
  const episodeName = item.nextEpisodeName?.trim();
  if (episodeName) return episodeName;
  return `Episode ${item.nextEpisodeNumber ?? 1}`;
}

// The quiet second line: progress plus runtime, or the air date for
// not-yet-released episodes.
export function getContinueWatchingMetaLine(item: {
  isUpcoming?: boolean;
  nextAirDate?: number | null;
  nextEpisodeRuntime?: number | null;
  totalEpisodes?: number;
  totalWatched?: number;
  isCaughtUp?: boolean;
}) {
  if (isContinueWatchingComplete(item)) {
    return "You're up to date";
  }
  const runtime = formatContinueWatchingRuntime(item.nextEpisodeRuntime);
  return [getContinueWatchingSubtitle(item), runtime].filter(Boolean).join(" · ");
}

export function getContinueWatchingContextLine(item: {
  isUpcoming?: boolean;
  nextAirDate?: number | null;
  nextEpisodeName?: string | null;
  totalEpisodes?: number;
  totalWatched?: number;
  isCaughtUp?: boolean;
}) {
  const subtitle = getContinueWatchingSubtitle(item);
  const episodeName = item.nextEpisodeName?.trim();
  if (!episodeName || subtitle === "All caught up") return subtitle;
  return `${episodeName} · ${subtitle}`;
}

export function getContinueWatchingVisibleContextLine(item: {
  isUpcoming?: boolean;
  nextAirDate?: number | null;
  nextEpisodeName?: string | null;
  totalEpisodes?: number;
  totalWatched?: number;
  isCaughtUp?: boolean;
}) {
  const subtitle = getContinueWatchingSubtitle(item);
  const episodeName = item.nextEpisodeName?.trim();
  if (!episodeName || subtitle === "All caught up") return subtitle;
  if (item.isUpcoming) return `${episodeName} · ${subtitle}`;
  return episodeName;
}

export function getContinueWatchingFreshnessLabel(
  item: {
    isUpcoming?: boolean;
    nextAirDate?: number | null;
    nextReleaseDate?: number | null;
    nextEpisodeReleasedToday?: boolean;
    totalEpisodes?: number;
    totalWatched?: number;
    isCaughtUp?: boolean;
  },
  now = Date.now(),
) {
  if (isContinueWatchingComplete(item)) return null;
  // "New" means dropped recently and still unwatched. A release date in the
  // future never qualifies (stale caches and timezone-skewed payloads land
  // here until fresh data arrives), and an old drop ages out of the badge.
  return isContinueWatchingFreshRelease(item, now) ? "New" : null;
}

export function isContinueWatchingComplete(item: {
  isUpcoming?: boolean;
  isCaughtUp?: boolean;
  totalEpisodes?: number;
  totalWatched?: number;
}) {
  if (item.isCaughtUp !== undefined) {
    return !item.isUpcoming && item.isCaughtUp;
  }
  const totalEpisodes = item.totalEpisodes ?? 0;
  const watchedCount = item.totalWatched ?? 0;
  return !item.isUpcoming && totalEpisodes > 0 && watchedCount >= totalEpisodes;
}

export function getContinueWatchingProgressRatio(item: {
  progressPct?: number;
  totalEpisodes?: number;
  totalWatched?: number;
  isUpcoming?: boolean;
  isCaughtUp?: boolean;
}) {
  if (isContinueWatchingComplete(item)) return 1;
  if (typeof item.progressPct === "number" && Number.isFinite(item.progressPct)) {
    return Math.min(1, Math.max(0, item.progressPct));
  }
  const totalEpisodes = item.totalEpisodes ?? 0;
  if (totalEpisodes <= 0) return 0;
  return Math.min(1, Math.max(0, (item.totalWatched ?? 0) / totalEpisodes));
}

export function getContinueWatchingBadgeLabel(item: {
  isUpcoming?: boolean;
  nextSeasonNumber?: number;
  nextEpisodeNumber?: number;
  totalEpisodes?: number;
  totalWatched?: number;
  isCaughtUp?: boolean;
}) {
  if (isContinueWatchingComplete(item)) {
    return "Complete";
  }
  const season = item.nextSeasonNumber ?? 1;
  const episode = item.nextEpisodeNumber ?? 1;
  return `S${String(season).padStart(2, "0")} · E${String(episode).padStart(2, "0")}`;
}

export function getContinueWatchingVisibleBadgeLabel(item: {
  isUpcoming?: boolean;
  nextSeasonNumber?: number;
  nextEpisodeNumber?: number;
  totalEpisodes?: number;
  totalWatched?: number;
  isCaughtUp?: boolean;
}) {
  if (isContinueWatchingComplete(item)) {
    return "Complete";
  }
  const season = item.nextSeasonNumber ?? 1;
  const episode = item.nextEpisodeNumber ?? 1;
  return `S${season} E${episode}`;
}

export function getContinueWatchingAccessibilityLabel(item: ContinueWatchingItem) {
  if (isContinueWatchingComplete(item)) {
    return `${item.show.title} is caught up`;
  }

  return [
    `Continue ${item.show.title}`,
    getContinueWatchingBadgeLabel(item),
    getContinueWatchingFreshnessLabel(item),
    getContinueWatchingContextLine(item),
  ]
    .filter(Boolean)
    .join(". ");
}

export function getContinueWatchingMarkWatchedLabel(item: ContinueWatchingItem) {
  return `Mark ${item.show.title} ${getContinueWatchingBadgeLabel(item)} watched`;
}

export function getActiveContinueWatchingItems(
  items: ContinueWatchingItem[] | null | undefined,
  now = Date.now(),
) {
  // Items an optimistic update just marked caught-up stay in the rail (shown
  // as "Complete") until the server confirms — dropping them immediately
  // makes the card vanish and flash back whenever more episodes exist.
  // Everything else must be watchable now or return within the horizon;
  // ranking keeps watchable episodes ahead of not-yet-aired ones even when
  // the payload came from an older server or an optimistic rewrite.
  return rankContinueWatchingItems(
    (items ?? []).filter(
      (item) =>
        item.optimisticCaughtUp === true ||
        (!isContinueWatchingComplete(item) && isContinueRailEligible(item, now)),
    ),
    now,
  );
}

// Held cards that fell out of a later payload keep rendering from the last
// snapshot only while they're settled (caught up / not yet aired): a
// snapshot of an actionable card could mark the wrong episode.
function isHeldSnapshotRenderable(item: ContinueWatchingItem) {
  return isContinueWatchingComplete(item) || item.isUpcoming === true;
}

export function useContinueWatchingItems(enabled = true) {
  return useQuery(
    api.episodeProgress.getUpNext,
    enabled ? getUpNextQueryArgs() : "skip",
  ) as ContinueWatchingItem[] | undefined;
}

export function getContinueWatchingPreviewItems(
  items: ContinueWatchingItem[] | null | undefined,
) {
  return getActiveContinueWatchingItems(items).flatMap((item) => {
    const title = item.show?.title?.trim();
    if (!title) return [];
    return [{ key: String(item.showId), title }];
  });
}

export function shouldRenderContinueWatchingEmptyState(
  items: ContinueWatchingItem[] | null | undefined,
  hideWhenEmpty = false,
) {
  return Array.isArray(items) && items.length === 0 && !hideWhenEmpty;
}

export function ContinueWatchingRailSkeleton({ index = 1 }: { index?: number }) {
  const accent = useAccent();
  const { width } = useWindowDimensions();
  const { cardWidth, cardHeight } = getContinueWatchingCardMetrics(width);
  return (
    <RailSkeleton
      index={index}
      kicker="Resume"
      title="Continue"
      accent={accent.ramp[500]}
      icon="play"
      variant="banner"
      cardWidth={cardWidth}
      cardHeight={cardHeight}
    />
  );
}

export const ContinueWatchingRail = memo(function ContinueWatchingRail({
  items: providedItems,
  activeItems: providedActiveItems,
  hideWhenEmpty = false,
  spotlight,
  index = 1,
  orderEpoch = 0,
}: ContinueWatchingRailProps = {}) {
  const accent = useAccent();
  const { width } = useWindowDimensions();
  const { cardWidth, cardHeight, gap } = getContinueWatchingCardMetrics(width);
  const queriedItems = useContinueWatchingItems(providedItems === undefined);
  const items = providedItems === undefined ? queriedItems : providedItems ?? undefined;
  const markEpisodeWatched = useMutation(
    api.episodeProgress.markEpisodeWatched,
  ).withOptimisticUpdate(optimisticMarkEpisodeWatched);
  const pendingMarkShowIds = useRef<Set<string>>(new Set());
  // Once the user marks something, the visible order (and the cards in it)
  // is pinned until the screen next re-ranks: a tap must never shuffle the
  // rail or yank the card that was just tapped.
  const heldOrderRef = useRef<{
    epoch: number;
    showIds: string[] | null;
    snapshots: Map<string, ContinueWatchingItem>;
  }>({ epoch: orderEpoch, showIds: null, snapshots: new Map() });
  if (heldOrderRef.current.epoch !== orderEpoch) {
    heldOrderRef.current = { epoch: orderEpoch, showIds: null, snapshots: new Map() };
  }
  const visibleItemsRef = useRef<ContinueWatchingItem[]>([]);

  const handleMarkWatched = useCallback(
    (item: ContinueWatchingItem) => {
      const showId = String(item.showId);
      // One in-flight mark per show: repeated taps before the server responds
      // would walk the optimistic pointer past episodes that don't exist.
      if (pendingMarkShowIds.current.has(showId) || isContinueWatchingComplete(item)) {
        return;
      }
      if (!heldOrderRef.current.showIds) {
        heldOrderRef.current.showIds = visibleItemsRef.current.map((entry) =>
          String(entry.showId),
        );
      }
      pendingMarkShowIds.current.add(showId);
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      const season = item.nextSeasonNumber ?? 1;
      const episode = item.nextEpisodeNumber ?? 1;
      void markEpisodeWatched({
        showId: item.showId,
        seasonNumber: season,
        episodeNumber: episode,
        episodeTitle: item.nextEpisodeName ?? undefined,
        createLog: true,
      })
        .catch(() => {})
        .finally(() => {
          pendingMarkShowIds.current.delete(showId);
        });
    },
    [markEpisodeWatched],
  );

  if (!items) {
    // Loading: hold the section's exact footprint with shimmer banners so the
    // headlining rail never pops in or shifts the surface below it.
    return spotlight ? <SpotlightSkeleton /> : <ContinueWatchingRailSkeleton index={index} />;
  }

  if (!spotlight && items.length === 0 && !shouldRenderContinueWatchingEmptyState(items, hideWhenEmpty)) {
    return null;
  }

  if (!spotlight && items.length === 0) {
    return (
      <View className="mt-4">
        <HomeSectionHeader
          index={index}
          kicker="Resume"
          title="Continue"
          accessibilityTitle="Continue watching"
          accent={accent.ramp[500]}
          icon="play"
        />
        <View className="mt-4 px-6">
          <Pressable
            onPress={() => {
              Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
              guardedPush("/search");
            }}
            style={styles.emptyCard}
            className="active:opacity-90"
            accessibilityRole="button"
            accessibilityLabel="Find a show to watch"
          >
            <View
              accessible={false}
              accessibilityElementsHidden
              aria-hidden={true}
              importantForAccessibility="no-hide-descendants"
              style={[styles.emptyIcon, { backgroundColor: accent.rgba(500, 0.16) }]}
            >
              <Ionicons name="play" size={20} color={accent.ramp[500]} />
            </View>
            <View className="flex-1 ml-4">
              <Text className="text-[15px] font-bold text-text-primary">
                Find a show
              </Text>
            </View>
            <Ionicons
              name="arrow-forward"
              size={18}
              color="#9BA1B0"
              accessible={false}
              accessibilityElementsHidden
              aria-hidden={true}
              importantForAccessibility="no"
            />
          </Pressable>
        </View>
      </View>
    );
  }

  const rankedActiveItems =
    providedActiveItems ?? getActiveContinueWatchingItems(items);
  const held = heldOrderRef.current;
  let activeItems = rankedActiveItems;
  if (held.showIds) {
    const present = new Set(items.map((item) => String(item.showId)));
    const snapshotFallbacks: ContinueWatchingItem[] = [];
    for (const showId of held.showIds) {
      const snapshot = held.snapshots.get(showId);
      if (!present.has(showId) && snapshot && isHeldSnapshotRenderable(snapshot)) {
        snapshotFallbacks.push(snapshot);
      }
    }
    activeItems = applyHeldContinueOrder(held.showIds, rankedActiveItems, [
      ...items,
      ...snapshotFallbacks,
    ]);
    for (const item of activeItems) {
      held.snapshots.set(String(item.showId), item);
    }
  }
  visibleItemsRef.current = activeItems;

  if (spotlight && activeItems.length > 0) {
    const slides = activeItems.slice(0, SPOTLIGHT_LIMIT).map((item): Spotlight => {
      const complete = isContinueWatchingComplete(item);
      const episode = getContinueWatchingVisibleBadgeLabel(item);
      const title = item.nextEpisodeName?.trim();
      const runtime = formatContinueWatchingRuntime(item.nextEpisodeRuntime);
      const progress = item.totalEpisodes && item.totalWatched
        ? `${item.totalWatched} of ${item.totalEpisodes} watched`
        : null;
      return {
        key: String(item.showId),
        image: item.nextEpisodeStillUrl || item.show.backdropUrl || item.show.posterUrl,
        title: item.show.title,
        context: complete ? "Caught up" : item.isUpcoming ? "Coming up"
          : [getContinueWatchingFreshnessLabel(item) ? "Just released" : item.totalWatched ? "Continue" : "Up next", progress]
            .filter(Boolean).join("  ·  "),
        detail: complete ? "All episodes watched" : [
          episode, title, item.isUpcoming ? getContinueWatchingSubtitle(item) : runtime,
        ].filter(Boolean).join("  ·  "),
        label: getContinueWatchingAccessibilityLabel(item),
        href: {
          pathname: "/show/[id]",
          params: complete ? { id: item.showId } : buildEpisodeDeepLinkParams(item, item.showId),
        },
        onPress: () => { void Haptics.selectionAsync(); },
        mark: !complete && !item.isUpcoming ? {
          label: getContinueWatchingMarkWatchedLabel(item), onPress: () => handleMarkWatched(item),
        } : undefined,
      };
    });
    // Announce one stable heading in the rotor, independent of which
    // episode is on screen. Each page remains its own accessible link.
    return (
      <View>
        <Text
          className="sr-only"
          accessibilityRole="header"
          accessibilityLabel={getHomeSectionHeaderAccessibilityLabel({ index, kicker: "Resume", title: "Continue watching" })}
          {...getSectionHeadingWebProps()}
        >Continue</Text>
        <HomeSpotlight slides={slides} resume />
      </View>
    );
  }

  if (spotlight && !activeItems.length) {
    if (spotlight.fallback.length) return <HomeSpotlight slides={spotlight.fallback} />;
    if (spotlight.loading) return <SpotlightSkeleton />;
    if (hideWhenEmpty) return null;
  }
  if (activeItems.length === 0) {
    return (
      <View className="mt-4">
        <HomeSectionHeader
          index={index}
          kicker="Resume"
          title="Continue"
          accessibilityTitle="Continue watching"
          accent={accent.ramp[500]}
          icon="play"
        />
        <View className="mt-4 px-6">
          <Pressable
            onPress={() => {
              Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
              guardedPush("/search");
            }}
            style={styles.emptyCard}
            className="active:opacity-90"
            accessibilityRole="button"
            accessibilityLabel="Find a fresh show to watch"
          >
            <View
              accessible={false}
              accessibilityElementsHidden
              aria-hidden={true}
              importantForAccessibility="no-hide-descendants"
              style={[styles.emptyIcon, { backgroundColor: accent.rgba(500, 0.16) }]}
            >
              <Ionicons name="checkmark" size={20} color={accent.ramp[500]} />
            </View>
            <View className="flex-1 ml-4">
              <Text className="text-[15px] font-bold text-text-primary">
                Find something new
              </Text>
            </View>
            <Ionicons
              name="arrow-forward"
              size={18}
              color="#9BA1B0"
              accessible={false}
              accessibilityElementsHidden
              aria-hidden={true}
              importantForAccessibility="no"
            />
          </Pressable>
        </View>
      </View>
    );
  }

  return (
    <View className="mt-4">
      <HomeSectionHeader
        index={index}
        kicker="Resume"
        title="Continue"
        accessibilityTitle="Continue watching"
        accent={accent.ramp[500]}
        icon="play"
        actionLabel="All shows"
        actionHref="/continue"
      />
      <HorizontalRail
        accessibilityLabel="Continue watching rail"
        decelerationRate="fast"
        contentContainerStyle={styles.rail}
        snapToInterval={cardWidth + gap}
      >
        {activeItems.map((item, index) => (
          <ContinueWatchingCard
            key={item.showId}
            item={item}
            index={index}
            cardWidth={cardWidth}
            cardHeight={cardHeight}
            onMarkWatched={handleMarkWatched}
          />
        ))}
      </HorizontalRail>
    </View>
  );
});

export const ContinueWatchingCard = memo(function ContinueWatchingCard({
  item,
  index,
  cardWidth,
  cardHeight,
  onMarkWatched,
}: {
  item: ContinueWatchingItem;
  index: number;
  cardWidth: number;
  cardHeight: number;
  onMarkWatched: (item: ContinueWatchingItem) => void;
}) {
  const accent = useAccent();
  const epLabel = getContinueWatchingVisibleBadgeLabel(item);
  const freshnessLabel = getContinueWatchingFreshnessLabel(item);
  const imageUrl =
    item.nextEpisodeStillUrl ?? item.show.backdropUrl ?? item.show.posterUrl ?? null;
  const episodeTitle = getContinueWatchingEpisodeTitle(item);
  const metaLine = getContinueWatchingMetaLine(item);
  const progressRatio = getContinueWatchingProgressRatio(item);
  const complete = isContinueWatchingComplete(item);
  const showProgressBar = !item.isUpcoming && (item.totalEpisodes ?? 0) > 0;
  const showMarkWatched = !item.isUpcoming && !complete;

  // Caught-up cards land on the show page; active ones carry the episode
  // deep-link params so the sheet opens instantly (query params on web).
  const cardHref = complete
    ? { pathname: "/show/[id]" as const, params: { id: item.showId } }
    : {
        pathname: "/show/[id]" as const,
        params: buildEpisodeDeepLinkParams(item, item.showId),
      };

  return (
    <Animated.View
      entering={
        ENABLE_ENTRY_ANIMATIONS
          ? FadeInRight.delay(index * 35).duration(300)
          : undefined
      }
      style={{ width: cardWidth }}
    >
      <View style={[styles.cardWrap, { width: cardWidth }]}>
        <LinkPressable
          href={cardHref}
          onPress={() => Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light)}
          accessibilityRole="button"
          accessibilityLabel={getContinueWatchingAccessibilityLabel(item)}
          style={[styles.card, { height: cardHeight, width: cardWidth }]}
          className="active:opacity-90 hover:opacity-90 web:transition-opacity"
        >
          {imageUrl ? (
            <Image
              source={{ uri: imageUrl }}
              style={styles.image}
              contentFit="cover"
              cachePolicy="memory-disk"
              priority="high"
              transition={200}
            />
          ) : (
            <HomeArtworkFallback
              testID={`continue-artwork-fallback-${item.showId}`}
              title={item.show.title}
              subtitle={null}
              accent={accent.ramp[500]}
              compact
              markVisible={false}
            />
          )}

          {/* One scrim, three jobs: legible chips up top, clean art through
              the middle, and a deep floor for the copy block. */}
          <LinearGradient
            colors={[
              "rgba(13,15,20,0.34)",
              "rgba(13,15,20,0.02)",
              "rgba(5,8,14,0.60)",
              "rgba(5,8,14,0.98)",
            ]}
            locations={[0, 0.26, 0.59, 1]}
            style={[StyleSheet.absoluteFill, styles.pointerNone]}
          />

          <View style={styles.badgeRow}>
            <View
              testID={`continue-episode-chip-${item.showId}`}
              style={styles.epBadge}
            >
              <Text
                className="text-[11px] font-bold text-white"
                style={{ letterSpacing: 0.2 }}
              >
                {epLabel}
              </Text>
            </View>
            {freshnessLabel ? (
              <View
                testID={`continue-freshness-chip-${item.showId}`}
                style={[styles.freshBadge, { backgroundColor: accent.rgba(500, 0.92) }]}
              >
                <Text className="text-[10px] font-black text-white" style={{ letterSpacing: 0.4 }}>
                  {freshnessLabel}
                </Text>
              </View>
            ) : null}
          </View>

          <View
            style={[
              styles.overlayCopy,
              showMarkWatched ? styles.overlayCopyWithAction : null,
            ]}
          >
            <Text
              className="text-[12px] font-bold text-white/90 uppercase"
              style={{ letterSpacing: 1 }}
              numberOfLines={1}
            >
              {item.show.title}
            </Text>
            <Text
              className="text-[20px] font-extrabold tracking-tight text-white mt-0.5"
              numberOfLines={1}
            >
              {episodeTitle}
            </Text>
            <Text className="text-[13px] font-medium text-white/85 mt-0.5" numberOfLines={1}>
              {metaLine}
            </Text>
          </View>

          {showProgressBar ? (
            <View
              testID={`continue-progress-track-${item.showId}`}
              style={styles.progressTrack}
            >
              <View
                testID={`continue-progress-fill-${item.showId}`}
                style={[
                  styles.progressFill,
                  {
                    backgroundColor: accent.ramp[500],
                    width: `${Math.round(progressRatio * 100)}%`,
                  },
                ]}
              />
            </View>
          ) : null}
        </LinkPressable>

        {showMarkWatched ? (
          <Pressable
            onPress={() => {
              onMarkWatched(item);
            }}
            style={styles.checkButton}
            className="active:opacity-70 hover:opacity-90 web:transition-opacity"
            accessibilityRole="button"
            accessibilityLabel={getContinueWatchingMarkWatchedLabel(item)}
            {...(Platform.OS === "web"
              ? { title: getContinueWatchingMarkWatchedLabel(item) }
              : null)}
            hitSlop={4}
          >
            <View
              testID={`continue-mark-watched-glyph-${item.showId}`}
              style={[
                styles.checkButtonGlyph,
                { backgroundColor: accent.rgba(500, 0.92) },
              ]}
            >
              <Ionicons
                name="checkmark"
                size={18}
                color="#FFFFFF"
                accessible={false}
                accessibilityElementsHidden
                aria-hidden={true}
                importantForAccessibility="no"
              />
            </View>
          </Pressable>
        ) : null}
      </View>
    </Animated.View>
  );
});

const styles = StyleSheet.create({
  rail: {
    gap: CARD_GAP,
    paddingHorizontal: 24,
    paddingTop: 6,
  },
  cardWrap: {
    position: "relative",
  },
  card: {
    backgroundColor: "#161A22",
    borderColor: "rgba(255,255,255,0.08)",
    borderRadius: 20,
    borderWidth: 1,
    overflow: "hidden",
    position: "relative",
  },
  image: {
    ...StyleSheet.absoluteFillObject,
  },
  badgeRow: {
    alignItems: "center",
    flexDirection: "row",
    gap: 6,
    left: 12,
    position: "absolute",
    right: 12,
    top: 12,
  },
  epBadge: {
    backgroundColor: "rgba(13,15,20,0.55)",
    borderColor: "rgba(255,255,255,0.10)",
    borderRadius: 999,
    borderWidth: 1,
    paddingHorizontal: 8,
    paddingVertical: 3,
  },
  freshBadge: {
    borderRadius: 999,
    paddingHorizontal: 8,
    paddingVertical: 3,
  },
  overlayCopy: {
    bottom: 15,
    left: 14,
    position: "absolute",
    right: 14,
  },
  overlayCopyWithAction: {
    right: 58,
  },
  progressTrack: {
    backgroundColor: "rgba(255,255,255,0.22)",
    bottom: 0,
    height: 4,
    left: 0,
    position: "absolute",
    right: 0,
  },
  progressFill: {
    height: "100%",
  },
  checkButton: {
    alignItems: "center",
    bottom: 14,
    height: CONTINUE_WATCHING_MARK_WATCHED_TOUCH_TARGET,
    justifyContent: "center",
    position: "absolute",
    right: 8,
    width: CONTINUE_WATCHING_MARK_WATCHED_TOUCH_TARGET,
  },
  checkButtonGlyph: {
    alignItems: "center",
    borderColor: "rgba(255,255,255,0.18)",
    borderRadius: 999,
    borderWidth: 1,
    height: 34,
    justifyContent: "center",
    width: 34,
  },
  emptyCard: {
    alignItems: "center",
    backgroundColor: "#161A22",
    borderColor: "rgba(255,255,255,0.06)",
    borderRadius: 8,
    borderWidth: 1,
    flexDirection: "row",
    paddingHorizontal: 18,
    paddingVertical: 18,
  },
  emptyIcon: {
    alignItems: "center",
    borderRadius: 8,
    height: 44,
    justifyContent: "center",
    width: 44,
  },
  pointerNone: {
    pointerEvents: "none",
  },
});
