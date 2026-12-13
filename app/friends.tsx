import { ReadingHeader } from "../components/ReadingHeader";
import { LinkPressable } from "../components/LinkPressable";
import { useCallback, useMemo, useState } from "react";
import { ActivityIndicator, Platform, Pressable, RefreshControl, Text, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import * as Haptics from "expo-haptics";

import { ContactsSyncCard } from "../components/ContactsSyncCard";
import { EmptyState } from "../components/EmptyState";
import { FlashList } from "../components/FlashList";
import { PersonChip, getFriendsActivityPeople, FriendActivityRow } from "../components/FriendsActivity";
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
import { useIsDesktopWeb } from "../lib/webLayout";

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
  const contactStatus = useQuery(api.contacts.getStatus, hasProfile ? {} : "skip") ?? null;
  // Silent daily resync keeps matches fresh; the card below is the explicit
  // first-sync entry point for people who never connected contacts.
  const { isSyncing, syncNow } = useContactSync({
    enabled: hasProfile,
    hasSyncedBefore: Boolean(contactStatus?.hasSynced),
  });
  const contactMatches =
    useQuery(api.contacts.getMatches, hasProfile && contactStatus?.hasSynced ? { limit: 4 } : "skip") ??
    [];
  const suggested = useQuery(api.users.suggested, hasProfile ? { limit: 4 } : "skip") ?? [];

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
        ...["users:me", "contacts:getStatus", "contacts:getMatches", "users:suggested"].map((name) =>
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
  const showSyncPrompt = Platform.OS !== "web" && Boolean(contactStatus && !contactStatus.hasSynced);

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
            <Text className="mb-4 text-[21px] font-bold tracking-tight text-text-primary">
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
      <ReadingHeader
        title="Friends"
        action={
          <View className="flex-row items-center gap-2">
            {isDesktopWeb && (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Refresh"
                onPress={handleRefresh}
                disabled={refreshing}
                className="h-11 w-11 items-center justify-center active:opacity-70"
              >
                {refreshing ? (
                  <ActivityIndicator color="#9BA1B0" />
                ) : (
                  <Ionicons name="refresh" size={20} color="#BEC6D3" />
                )}
              </Pressable>
            )}
            <LinkPressable
              href="/search?mode=people"
              accessibilityLabel="Find people"
              className="h-11 w-11 items-center justify-center rounded-full bg-white/10 active:opacity-70"
            >
              <Ionicons name="person-add-outline" size={20} color="#F1F3F7" />
            </LinkPressable>
          </View>
        }
      />
      <View className="flex-1 px-6">
        <LinkPressable
          href="/blend"
          accessibilityLabel="Make a blend"
          className="min-h-[60px] flex-row items-center gap-4 border-b border-dark-border py-3 active:opacity-70"
        >
          <View className="flex-1">
            <Text className="text-[17px] font-semibold text-brand-300">Make a blend</Text>
            <Text className="mt-0.5 text-sm text-text-secondary">Find a show to watch together.</Text>
          </View>
          <Ionicons name="arrow-forward" size={18} color="#BEC6D3" />
        </LinkPressable>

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
