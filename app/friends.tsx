import { useCallback, useMemo, useState } from "react";
import {
  ActivityIndicator,
  Platform,
  Pressable,
  RefreshControl,
  Text,
  View,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { router } from "expo-router";
import * as Haptics from "expo-haptics";

import { PageHeading } from "../components/PageHeading";
import { ContactsSyncCard } from "../components/ContactsSyncCard";
import { EmptyState } from "../components/EmptyState";
import { FlashList } from "../components/FlashList";
import {
  PersonChip,
  getFriendsActivityPeople,
  FriendActivityRow,
} from "../components/FriendsActivity";
import { GlassPressable } from "../components/NativeGlass";
import { HorizontalRail } from "../components/HorizontalRail";
import { Screen } from "../components/Screen";
import { ShimmerBlock } from "../components/ShowDetailSkeleton";
import { useAccent } from "../lib/appearanceStore";
import { api } from "../lib/plotlist/api";
import { buildFriendActivity, type FriendActivityEntry } from "../lib/friendsActivity";
import { useAuth, usePaginatedQuery, useQuery } from "../lib/plotlist/react";
import { queryClient } from "../lib/queryClient";
import { useContactSync } from "../lib/useContactSync";
import { useRefetchWhenStale } from "../lib/useRefetchWhenStale";
import { SHOW_BACK_BUTTON, useIsDesktopWeb } from "../lib/webLayout";

const PAGE_SIZE = 40;
const FEED_STALE_AFTER_MS = 60 * 1000;

function ActivityRowSkeleton() {
  return (
    <View className="flex-row items-center gap-3 py-3">
      <ShimmerBlock width={40} height={40} radius={20} />
      <View className="flex-1 gap-2">
        <ShimmerBlock width="70%" height={14} radius={7} />
        <ShimmerBlock width="40%" height={11} radius={6} />
      </View>
      <ShimmerBlock width={40} height={60} radius={8} />
    </View>
  );
}

export default function FriendsScreen() {
  const accent = useAccent();
  const { isAuthenticated } = useAuth();
  const isDesktopWeb = useIsDesktopWeb();
  const me = useQuery(api.users.me, isAuthenticated ? {} : "skip");
  const hasProfile = Boolean(me?._id);

  const {
    results: feed,
    status,
    loadMore,
  } = usePaginatedQuery(api.feed.listForUser, hasProfile ? {} : "skip", {
    initialNumItems: PAGE_SIZE,
  });
  // Friends post without any local mutation, so a feed opened from a warm
  // cache (or foregrounded after a while) refetches when it is old enough.
  useRefetchWhenStale(api.feed.listForUser, hasProfile ? {} : "skip", {
    maxAgeMs: FEED_STALE_AFTER_MS,
    paginated: true,
  });

  // Same query keys as the home Friends section, so this screen opens warm.
  const contactStatus =
    useQuery(api.contacts.getStatus, hasProfile ? {} : "skip") ?? null;
  // Silent daily resync keeps matches fresh; the card below is the explicit
  // first-sync entry point for people who never connected contacts.
  const { isSyncing, syncNow } = useContactSync({
    enabled: hasProfile,
    hasSyncedBefore: Boolean(contactStatus?.hasSynced),
  });
  const contactMatches =
    useQuery(
      api.contacts.getMatches,
      hasProfile && contactStatus?.hasSynced ? { limit: 4 } : "skip",
    ) ?? [];
  const suggested =
    useQuery(api.users.suggested, hasProfile ? { limit: 4 } : "skip") ?? [];

  const entries = useMemo(
    () => buildFriendActivity(feed, { viewerId: me?._id ?? null }),
    [feed, me?._id],
  );
  const people = useMemo(
    () =>
      getFriendsActivityPeople(
        [
          { source: "contacts", people: contactMatches },
          { source: "suggested", people: suggested },
        ],
        me?._id ?? null,
      ),
    [contactMatches, suggested, me?._id],
  );

  const renderItem = useCallback(
    ({ item, index }: { item: FriendActivityEntry; index: number }) => (
      <FriendActivityRow entry={item} isLast={index === entries.length - 1} />
    ),
    [entries.length],
  );

  const [refreshing, setRefreshing] = useState(false);
  const handleRefresh = useCallback(async () => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    setRefreshing(true);
    try {
      // Only what this screen reads — a blanket ["plotlist-rpc"] invalidation
      // used to refetch every mounted query in the app on a pull. A pull is
      // also the natural moment for people suggestions to re-rank.
      await Promise.all([
        ...[
          "users:me",
          "contacts:getStatus",
          "contacts:getMatches",
          "users:suggested",
        ].map((name) =>
          queryClient.invalidateQueries({
            queryKey: ["plotlist-rpc", "query", name],
            refetchType: "active",
          }),
        ),
        queryClient.invalidateQueries({
          queryKey: ["plotlist-rpc", "paginated", "feed:listForUser"],
          refetchType: "active",
        }),
      ]);
    } finally {
      setRefreshing(false);
    }
  }, []);

  // Device contact sync is native-only; the web header skips the prompt.
  const showSyncPrompt =
    Platform.OS !== "web" && Boolean(contactStatus && !contactStatus.hasSynced);

  const listHeader = useMemo(() => {
    if (people.length === 0 && !showSyncPrompt) return null;
    return (
      <View className="pb-3">
        {showSyncPrompt ? (
          <View className="mb-4">
            <ContactsSyncCard
              variant="compact"
              title="Find friends from your contacts"
              description="See who's already on Plotlist and invite the rest. Numbers are hashed — they never leave your phone in the clear."
              buttonLabel="Sync contacts"
              onPress={() => void syncNow()}
              loading={isSyncing}
            />
          </View>
        ) : null}
        {people.length > 0 ? (
          <>
            <Text className="mb-2 text-xs font-bold uppercase tracking-widest text-text-tertiary">
              Add friends
            </Text>
            <HorizontalRail contentContainerStyle={{ gap: 12, paddingBottom: 8 }}>
              {people.map((person, idx) => (
                <PersonChip key={person.user._id} person={person} index={idx} />
              ))}
            </HorizontalRail>
          </>
        ) : null}
      </View>
    );
  }, [people, showSyncPrompt, isSyncing, syncNow]);

  return (
    <Screen>
      <View className="flex-1 px-6 pt-2">
        <View className="flex-row items-center gap-3">
          {SHOW_BACK_BUTTON ? (
            <GlassPressable
            onPress={() => {
              Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
              router.back();
            }}
            accessibilityRole="button"
            accessibilityLabel="Go back"
            radius={20}
            variant="control"
            contentStyle={{
              alignItems: "center",
              height: 40,
              justifyContent: "center",
              width: 40,
            }}
          >
            <Ionicons name="chevron-back" size={20} color="#F1F3F7" />
          </GlassPressable>
          ) : null}
          <View className="flex-1">
            <PageHeading>Friends</PageHeading>
            <Text className="mt-0.5 text-xs text-text-tertiary">
              What people you follow are watching
            </Text>
          </View>
          {isDesktopWeb ? (
            // Pointer users have no pull-to-refresh; give them a button.
            <Pressable
              onPress={handleRefresh}
              disabled={refreshing}
              accessibilityRole="button"
              accessibilityLabel="Refresh"
              hitSlop={8}
              {...({ title: "Refresh" } as object)}
              className="h-10 w-10 items-center justify-center rounded-full border border-dark-border bg-dark-card web:transition-colors hover:bg-dark-hover"
            >
              {refreshing ? (
                <ActivityIndicator size="small" color="#9BA1B0" />
              ) : (
                <Ionicons name="refresh" size={17} color="#9BA1B0" />
              )}
            </Pressable>
          ) : null}
          <Pressable
            onPress={() => {
              Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
              router.push("/blend");
            }}
            accessibilityRole="button"
            accessibilityLabel="Make a blend"
            hitSlop={8}
            {...(Platform.OS === "web" ? { title: "Make a blend" } : null)}
            className="h-10 w-10 items-center justify-center rounded-full border border-dark-border bg-dark-card web:transition-colors active:bg-dark-hover hover:bg-dark-hover"
          >
            <Ionicons name="color-wand-outline" size={17} color="#9BA1B0" />
          </Pressable>
          <Pressable
            onPress={() => {
              Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
              router.push("/search?mode=people");
            }}
            accessibilityRole="button"
            accessibilityLabel="Find people"
            hitSlop={8}
            {...(Platform.OS === "web" ? { title: "Find people" } : null)}
            className="h-10 w-10 items-center justify-center rounded-full border border-dark-border bg-dark-card web:transition-colors active:bg-dark-hover hover:bg-dark-hover"
          >
            <Ionicons name="person-add-outline" size={17} color="#9BA1B0" />
          </Pressable>
        </View>

        <View className="mt-4 flex-1">
          {status === "LoadingFirstPage" ? (
            <View className="pt-2">
              {Array.from({ length: 8 }, (_, index) => (
                <ActivityRowSkeleton key={index} />
              ))}
            </View>
          ) : entries.length > 0 ? (
            <FlashList
              data={entries}
              renderItem={renderItem}
              keyExtractor={(item: FriendActivityEntry) => item.key}
              estimatedItemSize={78}
              contentContainerStyle={{ paddingBottom: 40, paddingTop: 8 }}
              refreshControl={
                <RefreshControl
                  refreshing={refreshing}
                  onRefresh={handleRefresh}
                  tintColor={accent.ramp[400]}
                />
              }
              ListHeaderComponent={listHeader}
              ListFooterComponent={
                status === "LoadingMore" ? (
                  <View className="items-center py-6">
                    <ActivityIndicator color={accent.ramp[400]} />
                  </View>
                ) : null
              }
              onEndReached={() => {
                if (status === "CanLoadMore") {
                  loadMore(PAGE_SIZE);
                }
              }}
              onEndReachedThreshold={0.5}
            />
          ) : (
            <View className="pt-2">
              {listHeader}
              <EmptyState
                icon="people-outline"
                title="No activity yet"
                description="Follow people to see what they watch, rate, and review — it all lands here."
              />
            </View>
          )}
        </View>
      </View>
    </Screen>
  );
}
