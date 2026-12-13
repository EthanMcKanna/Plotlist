import { ReadingHeader } from "../components/ReadingHeader";
import { LinkPressable } from "../components/LinkPressable";
import { useCallback, useMemo, useState } from "react";
import { ActivityIndicator, Pressable, Text, View } from "react-native";
import * as Haptics from "expo-haptics";

import { Avatar } from "../components/Avatar";
import { EmptyState } from "../components/EmptyState";
import { FlashList } from "../components/FlashList";
import { Screen } from "../components/Screen";
import { api } from "../lib/plotlist/api";
import { notifyError } from "../lib/dialogs";
import { removeIncomingFollowRequestFromCaches } from "../lib/followOptimistic";
import { useMutation, usePaginatedQuery } from "../lib/plotlist/react";
import { queryClient } from "../lib/queryClient";

function FollowRequestRow({
  item,
  onAccept,
  onDecline,
}: {
  item: any;
  onAccept: (requesterId: string) => void;
  onDecline: (requesterId: string) => void;
}) {
  const nameLabel = item.user.displayName ?? item.user.username ?? "User";
  const subtitleParts: string[] = [];
  if (item.inContacts) subtitleParts.push("In your contacts");
  if (item.isFollowing) subtitleParts.push("You follow them");
  if ((item.mutualCount ?? 0) > 0) {
    subtitleParts.push(`${item.mutualCount} mutual friend${item.mutualCount === 1 ? "" : "s"}`);
  }

  return (
    <View className="border-b border-dark-border/80 py-4">
      <View className="flex-row items-center gap-3">
        <LinkPressable
          href={`/profile/${item.user._id}`}
          onPress={() => {
            Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
          }}
          className="flex-1 flex-row items-center gap-3 active:opacity-80"
        >
          <Avatar uri={item.avatarUrl} label={nameLabel} size={44} />
          <View className="flex-1">
            <Text className="text-base font-semibold text-text-primary" numberOfLines={1}>
              {nameLabel}
            </Text>
            {item.user.username ? (
              <Text className="text-xs text-text-tertiary" numberOfLines={1}>
                @{item.user.username}
              </Text>
            ) : null}
            {subtitleParts.length > 0 ? (
              <Text className="mt-1 text-xs text-text-tertiary" numberOfLines={1}>
                {subtitleParts.join(" · ")}
              </Text>
            ) : null}
          </View>
        </LinkPressable>
      </View>
      <View className="mt-3 flex-row gap-2.5">
        <Pressable
          onPress={() => {
            Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
            onAccept(item.user._id);
          }}
          className="flex-1 items-center justify-center min-h-[44px] rounded-full bg-white py-2.5 active:opacity-80"
        >
          <Text className="text-sm font-semibold text-dark-bg">Approve</Text>
        </Pressable>
        <Pressable
          onPress={() => {
            Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
            onDecline(item.user._id);
          }}
          className="flex-1 items-center justify-center min-h-[44px] rounded-full bg-white/10 py-2.5 active:bg-dark-hover"
        >
          <Text className="text-sm font-semibold text-text-primary">Decline</Text>
        </Pressable>
      </View>
    </View>
  );
}

export default function FollowRequestsScreen() {
  const {
    results: requests,
    status,
    loadMore,
  } = usePaginatedQuery(api.followRequests.listIncoming, {}, { initialNumItems: 30 });
  const accept = useMutation(api.followRequests.accept);
  const decline = useMutation(api.followRequests.decline);
  // The row leaves the list on the tap. The cache patch covers the current
  // page and the badge count; pages already loaded are frozen in
  // usePaginatedQuery state, so a local hidden set covers those rows.
  const [resolvedIds, setResolvedIds] = useState<Set<string>>(() => new Set());
  const visibleRequests = useMemo(
    () => requests.filter((item: any) => !resolvedIds.has(item.user._id)),
    [requests, resolvedIds],
  );

  const listContentStyle = useMemo(() => ({ paddingVertical: 12 }), []);

  const markResolved = useCallback((requesterId: string, resolved: boolean) => {
    setResolvedIds((current) => {
      if (current.has(requesterId) === resolved) return current;
      const next = new Set(current);
      if (resolved) next.add(requesterId);
      else next.delete(requesterId);
      return next;
    });
  }, []);

  const resolveRequest = useCallback(
    async (
      requesterId: string,
      mutation: typeof accept,
      args: Record<string, string>,
      failureTitle: string,
      celebrate: boolean,
    ) => {
      markResolved(requesterId, true);
      try {
        await mutation.withOptimisticUpdate((localStore) => {
          removeIncomingFollowRequestFromCaches(localStore, queryClient, requesterId);
        })(args);
        if (celebrate) {
          Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
        }
      } catch (error) {
        markResolved(requesterId, false);
        notifyError(failureTitle, String(error));
      }
    },
    [markResolved],
  );

  const handleAccept = useCallback(
    (requesterId: string) =>
      resolveRequest(requesterId, accept, { requesterId }, "Could not approve request", true),
    [accept, resolveRequest],
  );

  const handleDecline = useCallback(
    (requesterId: string) =>
      resolveRequest(requesterId, decline, { requesterId }, "Could not decline request", false),
    [decline, resolveRequest],
  );

  const renderItem = useCallback(
    ({ item }: { item: any }) => (
      <FollowRequestRow item={item} onAccept={handleAccept} onDecline={handleDecline} />
    ),
    [handleAccept, handleDecline],
  );

  return (
    <Screen>
      <ReadingHeader title="Follow requests" />
      <View className="flex-1 px-6">
        <View className="mt-4 flex-1">
          {status === "LoadingFirstPage" ? (
            <View className="mt-16 items-center">
              <ActivityIndicator color="#8993A6" />
            </View>
          ) : visibleRequests.length > 0 ? (
            <FlashList
              data={visibleRequests}
              renderItem={renderItem}
              keyExtractor={(item: any) => item.user._id}
              estimatedItemSize={116}
              contentContainerStyle={listContentStyle}
              onEndReached={() => {
                if (status === "CanLoadMore") {
                  loadMore(30);
                }
              }}
              onEndReachedThreshold={0.5}
            />
          ) : (
            <View className="mt-4">
              <EmptyState
                icon="person-add-outline"
                title="No pending requests"
                description="When your account is private, people who want to follow you show up here for approval."
              />
            </View>
          )}
        </View>
      </View>
    </Screen>
  );
}
