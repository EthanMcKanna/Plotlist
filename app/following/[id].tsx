import { useCallback, useMemo } from "react";
import { Text, View } from "react-native";
import { PageHeading } from "../../components/PageHeading";
import { FlashList } from "../../components/FlashList";
import { useLocalSearchParams } from "expo-router";
import { usePaginatedQuery, useQuery } from "../../lib/plotlist/react";

import { Screen } from "../../components/Screen";
import { EmptyState } from "../../components/EmptyState";
import { UserListSkeleton } from "../../components/UserListSkeleton";
import { UserRow } from "../../components/UserRow";
import { api } from "../../lib/plotlist/api";
import type { Id } from "../../lib/plotlist/types";

export default function FollowingScreen() {
  const params = useLocalSearchParams();
  const userId = typeof params.id === "string" ? params.id : "";
  const userIdValue = userId as Id<"users">;

  const profile = useQuery(api.users.profile, { userId: userIdValue });
  const {
    results: following,
    status,
    loadMore,
  } = usePaginatedQuery(
    api.follows.listFollowingDetailed,
    { userId: userIdValue },
    { initialNumItems: 30 },
  );

  const listContentStyle = useMemo(() => ({ paddingVertical: 16 }), []);

  const renderItem = useCallback(
    ({ item }: { item: any }) => (
      <UserRow
        userId={item.user._id}
        displayName={item.user.displayName ?? item.user.name}
        username={item.user.username}
        avatarUrl={item.avatarUrl}
        isFollowing={item.isFollowing}
        followsYou={item.followsYou}
        isMutualFollow={item.isMutualFollow}
        mutualCount={item.mutualCount}
        inContacts={item.inContacts}
        showFollowButton={!item.isSelf}
      />
    ),
    [],
  );

  const profileName = profile?.user.displayName ?? profile?.user.name;

  return (
    <Screen>
      <View className="flex-1 px-6 pt-6">
        <PageHeading>Following</PageHeading>
        <Text className="mt-1 text-sm text-text-tertiary">
          {profileName
            ? `People ${profileName} follows`
            : "People this profile follows."}
        </Text>

        <View className="mt-6 flex-1">
          {status === "LoadingFirstPage" ? (
            <UserListSkeleton />
          ) : following.length > 0 ? (
            <FlashList
              data={following}
              renderItem={renderItem}
              keyExtractor={(item: any) => item.user._id}
              estimatedItemSize={92}
              contentContainerStyle={listContentStyle}
              ItemSeparatorComponent={() => <View style={{ height: 10 }} />}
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
                icon="people-outline"
                title="Not following anyone yet"
                description="Follow a few people to see them here."
              />
            </View>
          )}
        </View>
      </View>
    </Screen>
  );
}
