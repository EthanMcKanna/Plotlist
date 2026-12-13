import { useCallback, useMemo } from "react";
import { ActivityIndicator, Pressable, Text, View } from "react-native";
import * as Haptics from "expo-haptics";
import { Image } from "expo-image";

import { PageHeading } from "../../components/PageHeading";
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
    <View className="flex-row items-center justify-between rounded-2xl border border-dark-border bg-dark-card px-4 py-3">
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
        className="items-center justify-center rounded-full border border-dark-border bg-dark-card px-4 py-2 active:bg-dark-hover hover:bg-dark-hover web:transition-colors"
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
      <View className="flex-1 px-6 pt-6">
        <PageHeading>Muted shows</PageHeading>
        <Text className="mt-1 text-sm text-text-tertiary">
          Muted shows never send episode, premiere, or streaming alerts. Mute a
          show from the bell on its page.
        </Text>

        <View className="mt-6 flex-1">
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
              ItemSeparatorComponent={() => <View style={{ height: 10 }} />}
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
