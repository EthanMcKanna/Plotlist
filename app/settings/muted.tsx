import { ReadingHeader } from "../../components/ReadingHeader";
import { useCallback, useMemo } from "react";
import { ActivityIndicator, Pressable, Text, View } from "react-native";
import * as Haptics from "expo-haptics";
import { Image } from "expo-image";

import { EmptyState } from "../../components/EmptyState";
import { FlashList } from "../../components/FlashList";
import { LinkPressable } from "../../components/LinkPressable";
import { Screen } from "../../components/Screen";
import { api } from "../../lib/plotlist/api";
import { notifyError } from "../../lib/dialogs";
import { useMutation, useQuery } from "../../lib/plotlist/react";

function MutedShowRow({
  item,
  onUnmute,
}: {
  item: any;
  onUnmute: (showId: string) => void;
}) {
  return (
    <View className="flex-row items-center justify-between border-b border-dark-border/70 py-3">
      <LinkPressable
        href={`/show/${item.showId}`}
        onPress={() => {
          Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
        }}
        className="flex-1 flex-row items-center gap-3 pr-3 active:opacity-80 hover:opacity-80 web:transition-opacity"
      >
        {item.posterUrl ? (
          <Image
            source={{ uri: item.posterUrl }}
            style={{ width: 36, height: 52, borderRadius: 6 }}
            contentFit="cover"
          />
        ) : (
          <View
            className="items-center justify-center rounded-md bg-dark-elevated"
            style={{ width: 36, height: 52 }}
          />
        )}
        <Text
          className="flex-1 text-base font-semibold text-text-primary"
          numberOfLines={2}
        >
          {item.title}
        </Text>
      </LinkPressable>
      <Pressable
        onPress={() => {
          Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
          onUnmute(item.showId);
        }}
        className="items-center justify-center min-h-[44px] rounded-full bg-white/10 px-4 py-2 active:opacity-70 web:transition-colors"
      >
        <Text className="text-xs font-semibold text-text-primary">Unmute</Text>
      </Pressable>
    </View>
  );
}

export default function MutedShowsScreen() {
  const mutedShows = useQuery(api.notifications.getMutedShows) as any[] | undefined;
  const unmuteShow = useMutation(api.notifications.unmuteShow);

  const listContentStyle = useMemo(() => ({ paddingVertical: 16 }), []);

  // The row leaves on the tap; the mutation's rollback restores it on error.
  const handleUnmute = useCallback(
    async (showId: string) => {
      try {
        await unmuteShow.withOptimisticUpdate((localStore) => {
          const current = localStore.getQuery(api.notifications.getMutedShows, undefined);
          if (!Array.isArray(current)) return;
          localStore.setQuery(
            api.notifications.getMutedShows,
            undefined,
            current.filter((row: any) => row?.showId !== showId),
          );
        })({ showId });
        Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      } catch (error) {
        notifyError("Could not unmute", String(error));
      }
    },
    [unmuteShow],
  );

  const renderItem = useCallback(
    ({ item }: { item: any }) => <MutedShowRow item={item} onUnmute={handleUnmute} />,
    [handleUnmute],
  );

  return (
    <Screen>
      <ReadingHeader title="Muted shows" />
      <View className="flex-1 px-6 pt-2">
        <Text className="text-[15px] leading-[22px] text-text-secondary">
          Muted shows never send episode, premiere, or streaming alerts. Mute a
          show from the bell on its page.
        </Text>

        <View className="mt-4 flex-1">
          {mutedShows === undefined ? (
            <View className="mt-16 items-center">
              <ActivityIndicator color="#8993A6" />
            </View>
          ) : mutedShows.length > 0 ? (
            <FlashList
              data={mutedShows}
              renderItem={renderItem}
              keyExtractor={(item: any) => item.showId}
              estimatedItemSize={78}
              contentContainerStyle={listContentStyle}

            />
          ) : (
            <View className="mt-4">
              <EmptyState
                icon="notifications-off-outline"
                title="No muted shows"
                description="Everything you track can notify you. Mute noisy shows from the bell on their page."
              />
            </View>
          )}
        </View>
      </View>
    </Screen>
  );
}
