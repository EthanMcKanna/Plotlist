import { memo, useCallback, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { type Href } from "expo-router";
import * as Haptics from "expo-haptics";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { ShimmerBlock } from "../../components/ShowDetailSkeleton";
import { PageHeading } from "../../components/PageHeading";
import { useAccent } from "../../lib/appearanceStore";
import { confirmAction, notifyError } from "../../lib/dialogs";
import { guardedPush } from "../../lib/navigation";
import { useScrollToTopOnTabPress } from "../../lib/useScrollToTopOnTabPress";
import { useIsDesktopWeb } from "../../lib/webLayout";

import { ActionSheet, type ActionSheetOption } from "../../components/ActionSheet";
import { EmptyState } from "../../components/EmptyState";
import { FlashList } from "../../components/FlashList";
import { LinkPressable } from "../../components/LinkPressable";
import { Poster } from "../../components/Poster";
import { Screen } from "../../components/Screen";
import { DiscoveryFilters } from "../../components/DiscoveryFilters";
import {
  buildDiaryFeed,
  computeDiaryPulse,
  getDiaryApproxLabel,
  getDiaryEmptyCopy,
  getDiaryEpisodeLabel,
  diaryDayKey,
  diaryItemMatchesFilter,
  getDiaryItemRating,
  getDiaryItemReaction,
  getDiaryItemText,
  getDiaryItemTitle,
  getDiaryLogPrecision,
  isDiaryRewatch,
  withLocalDiaryTimestamps,
  type DiaryBingeRow,
  type DiaryDayActivity,
  type DiaryDayLabel,
  type DiaryEntryRow,
  type DiaryFilter,
  type DiaryItem,
  type DiaryLogItem,
  type DiaryMonthRow,
  type DiaryRow,
} from "../../lib/logDiary";
import { LogWatchSheet, type EditableWatchLog } from "../../components/LogWatchSheet";
import { formatTime } from "../../lib/format";
import { api } from "../../lib/plotlist/api";
import { cachedQueryArgs } from "../../lib/plotlist/cachedQueryArgs";
import { useAuth, useMutation, useQuery, useQueryState } from "../../lib/plotlist/react";
import { isOptimisticId, removeDiaryItem } from "../../lib/watchLogOptimistic";
import type { Id } from "../../lib/plotlist/types";
import { TabMountPlaceholder, useDeferredTabMount } from "../../lib/useDeferredTabMount";

const FILTER_OPTIONS: { key: DiaryFilter; title: string }[] = [
  { key: "all", title: "All" },
  { key: "episodes", title: "Episodes" },
  { key: "reviews", title: "Reviews" },
  { key: "notes", title: "Notes" },
];

const DAY_RAIL_WIDTH = 44;
const PAGE_SIZE = 40;
const MAX_LIMIT = 160;

type DiaryAction =
  | { type: "log"; logId: Id<"watchLogs">; showId: string | null; title: string; item: DiaryLogItem }
  | { type: "review"; reviewId: Id<"reviews">; showId: string | null; title: string };

export type LogSurfaceProps = {
  items: DiaryItem[];
  hasMore?: boolean;
  onLoadMore?: () => void;
  onDeleteLog?: (logId: Id<"watchLogs">, title: string) => void;
  onDeleteReview?: (reviewId: Id<"reviews">, title: string) => void;
  onEditLog?: (item: DiaryLogItem) => void;
  now?: number;
};

function lightHaptic() {
  void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
}

function mediumHaptic() {
  void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
}

function WeekStrip({ days, selected, onSelect }: {
  days: DiaryDayActivity[];
  selected: string | null;
  onSelect: (day: string | null) => void;
}) {
  const accent = useAccent();
  return (
    <View className="my-3 flex-row">
      {days.map(day => {
        const date = new Date(Number(day.key));
        const active = selected === day.key;
        return (
          <Pressable key={day.key} accessibilityRole="button" accessibilityState={{ selected: active }}
            accessibilityLabel={`${date.toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric" })}, ${day.count} ${day.count === 1 ? "entry" : "entries"}`}
            className="flex-1 items-center gap-1.5 py-2 active:opacity-60"
            onPress={() => { lightHaptic(); onSelect(active ? null : day.key); }}>
            <Text className="text-[12px] font-medium text-text-tertiary">{date.toLocaleDateString("en-US", { weekday: "short" })}</Text>
            <View className="h-8 w-8 items-center justify-center rounded-full"
              style={{ backgroundColor: active ? accent.ramp[300] : "transparent" }}>
              <Text className="text-[17px] font-semibold tabular-nums"
                style={{ color: active ? "#0D0F14" : day.isToday ? accent.ramp[300] : "#F1F3F7" }}>{date.getDate()}</Text>
            </View>
            <View style={{ width: day.count ? Math.min(26, 3 + day.count * 3) : 5, height: 4, borderRadius: 2,
              backgroundColor: day.count ? accent.ramp[400] : "#323743" }} />
          </Pressable>
        );
      })}
    </View>
  );
}

function DayRail({ label }: { label: DiaryDayLabel | null }) {
  const accent = useAccent();
  return (
    <View style={styles.dayRail}>
      {label ? (
        <>
          <Text
            className="text-[17px] font-bold"
            style={{ color: label.isToday ? accent.ramp[400] : "#F1F3F7" }}
          >
            {label.day}
          </Text>
          <Text className="text-[11px] font-semibold tracking-wide text-text-tertiary">
            {label.weekday}
          </Text>
        </>
      ) : null}
    </View>
  );
}

function MonthHeader({ row }: { row: DiaryMonthRow }) {
  return (
    <View className="mb-1 mt-6 px-6">
      <View className="flex-row items-baseline justify-between border-b border-dark-border/70 pb-2">
        <Text className="text-[13px] font-bold uppercase tracking-[2px] text-text-secondary">
          {row.label}
        </Text>
        <Text className="text-[12px] font-medium text-text-tertiary">
          {row.entryCount} {row.entryCount === 1 ? "entry" : "entries"}
        </Text>
      </View>
    </View>
  );
}

function RowShell({
  dayLabel,
  isLastOfDay,
  href,
  onPress,
  onLongPress,
  accessibilityLabel,
  children,
}: {
  dayLabel: DiaryDayLabel | null;
  isLastOfDay: boolean;
  // Static destination renders a real link on web; rows without one (show
  // not ingested yet) keep the plain Pressable.
  href?: Href | null;
  onPress: () => void;
  onLongPress?: () => void;
  accessibilityLabel: string;
  children: React.ReactNode;
}) {
  const content = (
    <View className="flex-row gap-3 py-3.5">
      {children}
    </View>
  );
  return (
    <View className="flex-row px-5">
      <DayRail label={dayLabel} />
      <View className="flex-1 flex-row items-center" style={isLastOfDay ? undefined : styles.rowDivider}>
        <View className="flex-1">
          {href ? (
            <LinkPressable href={href} accessibilityLabel={accessibilityLabel} onPress={onPress}
              onLongPress={onLongPress} className="active:opacity-70 hover:opacity-80">{content}</LinkPressable>
          ) : (
            <Pressable accessibilityLabel={accessibilityLabel} onPress={onPress}
              onLongPress={onLongPress} className="active:opacity-70">{content}</Pressable>
          )}
        </View>
        {onLongPress && (
          <Pressable accessibilityRole="button" accessibilityLabel={`More options, ${accessibilityLabel}`}
            onPress={onLongPress} className="-mr-3 h-11 w-11 items-center justify-center active:opacity-70">
            <Ionicons name="ellipsis-horizontal" size={18} color="#9BA1B0" />
          </Pressable>
        )}
      </View>
    </View>
  );
}

const EntryRow = memo(function EntryRow({
  row,
  onAction,
}: {
  row: DiaryEntryRow;
  onAction: (action: DiaryAction) => void;
}) {
  const item = row.item;
  const title = getDiaryItemTitle(item);
  const episodeLabel = getDiaryEpisodeLabel(item);
  const text = getDiaryItemText(item);
  const rating = getDiaryItemRating(item);
  const reaction = getDiaryItemReaction(item);
  const isReview = item.type === "review";
  const pending = isOptimisticId(isReview ? item.review._id : item.log._id);
  const href: Href | null = pending ? null : isReview
    ? `/review/${item.review._id}`
    : item.show?._id
      ? `/show/${item.show._id}`
      : null;
  const isRewatch = isDiaryRewatch(item);
  const precision = getDiaryLogPrecision(item);
  const approxLabel = getDiaryApproxLabel(item);
  // Exact entries show their clock time; day-precision backdates have the
  // date in the rail and need no time; month/year/unknown say so.
  const timeLabel =
    isReview || precision === "exact"
      ? formatTime(item.timestamp)
      : approxLabel ?? "";

  return (
    <RowShell
      dayLabel={row.dayLabel}
      isLastOfDay={row.isLastOfDay}
      href={href}
      accessibilityLabel={`${isReview ? "Review" : isRewatch ? "Rewatch entry" : "Watch entry"} for ${title}`}
      onPress={lightHaptic}
      onLongPress={pending ? undefined : () => {
        mediumHaptic();
        onAction(
          isReview
            ? { type: "review", reviewId: item.review._id, showId: item.show?._id ?? null, title }
            : { type: "log", logId: item.log._id, showId: item.show?._id ?? null, title, item },
        );
      }}
    >
      <Poster uri={item.show?.posterUrl} width={48} alt={title} />
      <View className="min-w-0 flex-1 justify-center">
        <Text className="text-[17px] font-semibold leading-[21px] text-text-primary" numberOfLines={2}>{title}</Text>
        <View className="mt-1 flex-row flex-wrap items-center gap-x-2 gap-y-1">
          <Text className="shrink text-[13px] font-medium text-brand-300" numberOfLines={2}>
            {[episodeLabel, isReview ? "Review" : isRewatch ? "Rewatch" : null].filter(Boolean).join(" · ") || "Watched"}
          </Text>
          {rating !== null && <Text className="text-[13px] font-semibold text-amber-300">★ {rating}</Text>}
          {reaction && <Text style={{ fontSize: 14 }}>{reaction}</Text>}
        </View>
        {isReview && item.review.spoiler ? (
          <Text className="mt-1.5 text-[14px] text-text-secondary">Contains spoilers</Text>
        ) : text ? (
          <Text className="mt-1.5 text-[15px] leading-[21px] text-text-primary" numberOfLines={3}>{text}</Text>
        ) : null}
        {(pending || !!timeLabel) && <Text className="mt-1 text-[12px] text-text-tertiary">{pending ? "Saving…" : timeLabel}</Text>}
      </View>
    </RowShell>
  );
});

function BingeRow({ row, expanded, onToggle }: { row: DiaryBingeRow; expanded: boolean; onToggle: () => void }) {
  return (
    <RowShell dayLabel={row.dayLabel} isLastOfDay={row.isLastOfDay && !expanded}
      accessibilityLabel={`${expanded ? "Collapse" : "Expand"} ${row.logs.length} episodes of ${row.title}`}
      onPress={() => { lightHaptic(); onToggle(); }}>
      <Poster uri={row.show?.posterUrl} width={48} alt={row.title} />
      <View className="min-w-0 flex-1 justify-center">
        <Text className="text-[17px] font-semibold text-text-primary" numberOfLines={2}>{row.title}</Text>
        {row.episodeRange && <Text className="mt-1 text-[13px] font-medium text-brand-300">{row.episodeRange}</Text>}
        <Text className="mt-1 text-[13px] text-text-secondary">{row.logs.length} episodes · {formatTime(row.timestamp)}</Text>
      </View>
      <View className="justify-center"><Ionicons name={expanded ? "chevron-up" : "chevron-down"} size={18} color="#9BA1B0" /></View>
    </RowShell>
  );
}

function DiaryHeader({ filter, days, selected, onSelect, onChangeFilter }: {
  filter: DiaryFilter;
  days: DiaryDayActivity[];
  selected: string | null;
  onSelect: (day: string | null) => void;
  onChangeFilter: (value: DiaryFilter) => void;
}) {
  const accent = useAccent();
  return (
    <View className="px-5 pt-4">
      <View className="flex-row items-center justify-between">
        <PageHeading>Log</PageHeading>
        <LinkPressable href="/me/stats" className="h-11 flex-row items-center gap-2">
          <Ionicons name="stats-chart" size={17} color={accent.ramp[300]} />
          <Text className="text-[15px] font-semibold text-brand-300">Stats</Text>
        </LinkPressable>
      </View>
      <WeekStrip days={days} selected={selected} onSelect={onSelect} />
      <DiscoveryFilters label="Filter log" inset={0} accent={accent.ramp[400]}
        choices={FILTER_OPTIONS} selected={filter} onChange={value => onChangeFilter(value as DiaryFilter)} />
      {selected && (
        <Pressable accessibilityRole="button" onPress={() => onSelect(null)} className="min-h-[44px] flex-row items-center justify-between">
          <Text className="text-[15px] text-text-secondary">
            {new Date(Number(selected)).toLocaleDateString("en-US", { weekday: "long", month: "short", day: "numeric" })}
          </Text>
          <Text className="text-[15px] font-semibold text-brand-300">All dates</Text>
        </Pressable>
      )}
    </View>
  );
}

function DiaryFooter({ hasMore }: { hasMore?: boolean }) {
  const accent = useAccent();
  if (hasMore) {
    return (
      <View className="items-center py-6">
        <ActivityIndicator color={accent.ramp[400]} />
      </View>
    );
  }
  return (
    <View className="items-center pb-2 pt-6">
      <View className="mb-2 h-px w-12 bg-dark-border" />
      <Text className="text-[12px] font-semibold text-text-tertiary">
        You're all caught up
      </Text>
    </View>
  );
}

function EmptyDiary() {
  return (
    <ScrollView contentContainerStyle={{ flexGrow: 1 }} className="px-6 pt-5">
      <PageHeading>Log</PageHeading>
      <View className="flex-1 justify-center pb-20">
        <EmptyState
          icon="book-outline"
          title="No entries yet"
          description="Log an episode or write a review to start your diary."
          action={{ href: "/search", label: "Find something to watch" }}
        />
      </View>
    </ScrollView>
  );
}

export function LogSurface({
  items,
  hasMore,
  onLoadMore,
  onDeleteLog,
  onDeleteReview,
  onEditLog,
  now = Date.now(),
}: LogSurfaceProps) {
  const insets = useSafeAreaInsets();
  const isDesktopWeb = useIsDesktopWeb();
  const listRef = useRef<any>(null);
  useScrollToTopOnTabPress(listRef);

  const [filter, setFilter] = useState<DiaryFilter>("all");
  const [pendingAction, setPendingAction] = useState<DiaryAction | null>(null);

  const [selectedDay, setSelectedDay] = useState<string | null>(null);
  const [expanded, setExpanded] = useState<string | null>(null);
  const pulse = useMemo(() => computeDiaryPulse(items.filter(item => diaryItemMatchesFilter(item, filter)), now), [items, filter, now]);
  const rows = useMemo(() => {
    const visible = selectedDay ? items.filter(item => diaryDayKey(item) === selectedDay) : items;
    const feed = buildDiaryFeed({ items: visible, filter, now });
    if (!expanded) return feed;
    return feed.flatMap<DiaryRow>(row => {
      if (row.id !== expanded || row.kind !== "binge") return [row];
      return [row, ...row.logs.map((item, index): DiaryEntryRow => ({
        kind: "entry", item, id: item.id, dayLabel: null, isLastOfDay: row.isLastOfDay && index === row.logs.length - 1,
      }))];
    });
  }, [filter, items, now, selectedDay, expanded]);

  const handleAction = useCallback((action: DiaryAction) => {
    setPendingAction(action);
  }, []);

  const actionOptions = useMemo<ActionSheetOption[]>(() => {
    if (!pendingAction) return [];
    const options: ActionSheetOption[] = [];
    if (pendingAction.showId) {
      const showId = pendingAction.showId;
      options.push({
        label: "Open show",
        icon: "tv-outline",
        onPress: () => guardedPush(`/show/${showId}`),
      });
    }
    if (pendingAction.type === "review") {
      const { reviewId, title } = pendingAction;
      options.push({
        label: "Open review",
        icon: "star-outline",
        onPress: () => guardedPush(`/review/${reviewId}`),
      });
      options.push({
        label: "Delete review",
        icon: "trash-outline",
        destructive: true,
        onPress: () => onDeleteReview?.(reviewId, title),
      });
    } else {
      const { logId, title, item } = pendingAction;
      // A just-saved entry keeps its optimistic id until the diary refetches;
      // the server can't edit or delete a row it hasn't named yet.
      if (isOptimisticId(logId)) {
        return options;
      }
      if (onEditLog) {
        options.push({
          label: "Edit entry",
          icon: "create-outline",
          onPress: () => onEditLog(item),
        });
      }
      options.push({
        label: "Delete entry",
        icon: "trash-outline",
        destructive: true,
        onPress: () => onDeleteLog?.(logId, title),
      });
    }
    return options;
  }, [onDeleteLog, onDeleteReview, onEditLog, pendingAction]);

  const renderRow = useCallback(
    ({ item }: { item: DiaryRow }) => {
      if (item.kind === "month") {
        return <MonthHeader row={item} />;
      }
      if (item.kind === "binge") {
        return <BingeRow row={item} expanded={expanded === item.id}
          onToggle={() => setExpanded(previous => previous === item.id ? null : item.id)} />;
      }
      return <EntryRow row={item} onAction={handleAction} />;
    },
    [handleAction, expanded],
  );

  const handleEndReached = useCallback(() => {
    if (hasMore) {
      onLoadMore?.();
    }
  }, [hasMore, onLoadMore]);

  if (items.length === 0) {
    return <EmptyDiary />;
  }

  const emptyCopy = selectedDay
    ? { title: "No matching entries", description: "Try another day or choose All dates." }
    : getDiaryEmptyCopy(filter);

  return (
    <View className="flex-1">
      <FlashList<DiaryRow>
        ref={listRef}
        data={rows}
        renderItem={renderRow}
        keyExtractor={(row: DiaryRow) => row.id}
        getItemType={(row: DiaryRow) => row.kind}
        estimatedItemSize={84}
        onEndReached={handleEndReached}
        onEndReachedThreshold={0.5}
        showsVerticalScrollIndicator={false}
        // 88 clears the floating tab bar; desktop web has side navigation
        // instead, so a slim breathing-room pad is enough.
        contentContainerStyle={{ paddingBottom: insets.bottom + (isDesktopWeb ? 24 : 88) }}
        ListHeaderComponent={
          <DiaryHeader
            filter={filter}
            selected={selectedDay}
            onSelect={setSelectedDay}
            days={pulse.days}
            onChangeFilter={setFilter}
          />
        }
        ListEmptyComponent={
          <View className="px-6 pt-4">
            <EmptyState icon="journal-outline" title={emptyCopy.title} description={emptyCopy.description} />
          </View>
        }
        ListFooterComponent={rows.length > 0 ? <DiaryFooter hasMore={hasMore} /> : null}
      />

      <ActionSheet
        visible={pendingAction !== null}
        onClose={() => setPendingAction(null)}
        title={pendingAction?.title}
        options={actionOptions}
      />
    </View>
  );
}

export default function LogScreen() {
  const tabMounted = useDeferredTabMount();
  if (!tabMounted) {
    return <TabMountPlaceholder />;
  }
  return <LogScreenContent />;
}

function LogScreenContent() {
  const { isAuthenticated } = useAuth();
  const me = useQuery(api.users.me, isAuthenticated ? {} : "skip");
  const [limit, setLimit] = useState(60);
  const [editingLog, setEditingLog] = useState<{
    log: EditableWatchLog;
    showId: string;
    showTitle: string;
  } | null>(null);
  // `limit` is part of the query key, so each load-more is a new query;
  // keepPreviousData holds the current diary on screen (footer spinner) until
  // the longer page lands instead of blanking to a full-screen spinner.
  const activityQuery = useQueryState(
    api.watchLogs.listActivityForUser,
    me?._id ? { userId: me._id, limit } : "skip",
    { keepPreviousData: true },
  );
  const activity = activityQuery.data;
  const activityFetching = activityQuery.isFetching;

  // A stable "now" (default-param Date.now() changed every render, so the
  // diary pulse/feed memos in LogSurface never hit). Frozen per mount is
  // fine: day boundaries only matter across app sessions.
  const now = useMemo(() => Date.now(), []);
  const items: DiaryItem[] = useMemo(
    () =>
      withLocalDiaryTimestamps((activity?.items as DiaryItem[] | undefined) ?? []),
    [activity?.items],
  );

  // The diary is cached once per `limit` it has been fetched at; drop the
  // entry from every one of them, not just the limit this screen is on.
  const removeDiaryItemEverywhere = useCallback((localStore: any, itemId: string) => {
    for (const queryArgs of cachedQueryArgs(api.watchLogs.listActivityForUser)) {
      const current = localStore.getQuery(api.watchLogs.listActivityForUser, queryArgs);
      const next = removeDiaryItem(current, itemId);
      if (next !== current) {
        localStore.setQuery(api.watchLogs.listActivityForUser, queryArgs, next);
      }
    }
  }, []);
  const deleteLog = useMutation(api.watchLogs.deleteLog).withOptimisticUpdate(
    (localStore, args) => removeDiaryItemEverywhere(localStore, args.logId),
  );
  const deleteReview = useMutation(api.reviews.deleteReview).withOptimisticUpdate(
    (localStore, args) => removeDiaryItemEverywhere(localStore, args.reviewId),
  );

  const handleDeleteLog = useCallback(
    (logId: Id<"watchLogs">, title: string) => {
      confirmAction({
        title: "Delete entry",
        message: `Remove your watch entry for "${title}"?`,
        confirmLabel: "Delete",
        destructive: true,
        onConfirm: () => {
          void deleteLog({ logId }).catch((error) => {
            notifyError("Could not delete", String(error));
          });
        },
      });
    },
    [deleteLog],
  );

  const handleDeleteReview = useCallback(
    (reviewId: Id<"reviews">, title: string) => {
      confirmAction({
        title: "Delete review",
        message: `Remove your review for "${title}"?`,
        confirmLabel: "Delete",
        destructive: true,
        onConfirm: () => {
          void deleteReview({ reviewId }).catch((error) => {
            notifyError("Could not delete", String(error));
          });
        },
      });
    },
    [deleteReview],
  );

  const handleLoadMore = useCallback(() => {
    // The list stays mounted while the next limit loads, so onEndReached can
    // keep firing; one in-flight page at a time.
    if (activityFetching) return;
    setLimit((current) => Math.min(current + PAGE_SIZE, MAX_LIMIT));
  }, [activityFetching]);

  if (!isAuthenticated || me === undefined || activity === undefined) {
    return (
      <Screen hasTabBar>
        <View className="gap-5 px-5 pt-4">
          <PageHeading>Log</PageHeading>
          {activityQuery.isError ? (
            <Pressable accessibilityRole="button" onPress={activityQuery.refetch} className="py-4">
              <Text className="text-[16px] text-brand-300">Couldn’t load your log. Try again</Text>
            </Pressable>
          ) : (
            <>
              <ShimmerBlock width="100%" height={75} radius={10} />
              <ShimmerBlock width="80%" height={28} radius={7} />
              {[1, 2, 3].map(key => <View key={key} className="flex-row items-center gap-4">
                <ShimmerBlock width={48} height={72} radius={6} />
                <ShimmerBlock width="56%" height={38} radius={5} />
              </View>)}
            </>
          )}
        </View>
      </Screen>
    );
  }

  return (
    <Screen hasTabBar>
      <LogSurface
        items={items}
        now={now}
        hasMore={Boolean(activity.hasMore) && limit < MAX_LIMIT}
        onLoadMore={handleLoadMore}
        onDeleteLog={handleDeleteLog}
        onDeleteReview={handleDeleteReview}
        onEditLog={(item) =>
          setEditingLog({
            log: item.log as EditableWatchLog,
            showId: item.show?._id ?? (item.log.showId as string),
            showTitle: getDiaryItemTitle(item),
          })
        }
      />

      <LogWatchSheet
        visible={editingLog !== null}
        onClose={() => setEditingLog(null)}
        showId={editingLog?.showId ?? ""}
        showTitle={editingLog?.showTitle ?? ""}
        editLog={editingLog?.log ?? null}
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  dayRail: {
    alignItems: "flex-start",
    paddingTop: 14,
    width: DAY_RAIL_WIDTH,
  },
  rowDivider: {
    borderBottomColor: "rgba(255,255,255,0.07)",
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
});
