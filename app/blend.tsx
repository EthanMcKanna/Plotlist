import { ReadingHeader } from "../components/ReadingHeader";
import { LinkPressable } from "../components/LinkPressable";
import { useCallback, useMemo } from "react";
import { Text, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import * as Haptics from "expo-haptics";

import { Avatar } from "../components/Avatar";
import { EmptyState } from "../components/EmptyState";
import { FlashList } from "../components/FlashList";
import { PageTitle } from "../components/PageTitle";
import { Screen } from "../components/Screen";
import { UserListSkeleton } from "../components/UserListSkeleton";
import { api } from "../lib/plotlist/api";
import { useAuth, usePaginatedQuery, useQuery } from "../lib/plotlist/react";

// Blend picker: choose a watch partner from the people you follow, then
// jump into the pair's blend page (/profile/[id]/blend).

export default function BlendPickerScreen() {
  const { isAuthenticated, isLoading: authLoading } = useAuth();
  const me = useQuery(api.users.me, isAuthenticated ? {} : "skip");
  const meId = (me as any)?._id ?? (me as any)?.id;

  const {
    results: following,
    status,
    loadMore,
  } = usePaginatedQuery(api.follows.listFollowingDetailed, meId ? { userId: meId } : "skip", {
    initialNumItems: 30,
  });

  const listContentStyle = useMemo(() => ({ paddingVertical: 16 }), []);

  const renderItem = useCallback(({ item }: { item: any }) => {
    const displayName =
      item.user.displayName ??
      item.user.name ??
      (item.user.username ? `@${item.user.username}` : "Someone");
    return (
      <LinkPressable
        href={`/profile/${item.user._id}/blend`}
        onPress={() => void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light)}
        accessibilityRole="button"
        accessibilityLabel={`Blend with ${displayName}`}
        className="flex-row items-center gap-3 border-b border-dark-border/70 py-4 active:opacity-80 web:transition-colors hover:bg-dark-hover"
      >
        <Avatar uri={item.avatarUrl} label={displayName} size={44} />
        <View className="flex-1">
          <Text className="text-[15px] font-bold text-text-primary" numberOfLines={1}>
            {displayName}
          </Text>
          {item.user.username ? (
            <Text className="mt-0.5 text-[12px] text-text-tertiary" numberOfLines={1}>
              @{item.user.username}
            </Text>
          ) : null}
        </View>
        <Ionicons name="chevron-forward" size={16} color="#6B7280" />
      </LinkPressable>
    );
  }, []);

  if (!authLoading && !isAuthenticated) {
    return (
      <Screen>
        <View className="flex-1 px-6 pt-6">
          <EmptyState
            icon="people-outline"
            title="Sign in to make a blend"
            description="Blends mix your taste with a friend's to find shows neither of you has seen."
          />
        </View>
      </Screen>
    );
  }

  return (
    <Screen>
      <PageTitle title="Blend" />
      <ReadingHeader title="Blend" />
      <View className="flex-1 px-6">
        <Text className="mt-2 text-base leading-[23px] text-text-secondary">
          Pick a friend to find shows you might both like and neither of you has seen.
        </Text>

        <View className="mt-4 flex-1">
          {status === "LoadingFirstPage" ? (
            <UserListSkeleton />
          ) : following.length > 0 ? (
            <FlashList
              data={following}
              renderItem={renderItem}
              keyExtractor={(item: any) => item.user._id}
              estimatedItemSize={72}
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
                icon="people-outline"
                title="Follow someone first"
                description="Blends need a partner — follow a friend and their taste joins yours."
              />
            </View>
          )}
        </View>
      </View>
    </Screen>
  );
}
