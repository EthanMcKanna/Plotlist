import { ReadingHeader } from "../../components/ReadingHeader";
import { useState } from "react";
import { Pressable, Text, View } from "react-native";
import * as Haptics from "expo-haptics";
import { useRouter } from "expo-router";
import { FlashList } from "../../components/FlashList";
import { useMutation, usePaginatedQuery, useQuery } from "../../lib/plotlist/react";

import { Screen } from "../../components/Screen";
import { api } from "../../lib/plotlist/api";
import { confirmAction, notifyError } from "../../lib/dialogs";
import { formatDate } from "../../lib/format";

export default function ReportsAdminScreen() {
  const router = useRouter();
  const me = useQuery(api.users.me);
  const { results: reports, status, loadMore } = usePaginatedQuery(
    api.reports.listOpen,
    me?.isAdmin ? {} : "skip",
    { initialNumItems: 20 },
  );
  const resolve = useMutation(api.reports.resolve);
  const [resolvingId, setResolvingId] = useState<string | null>(null);

  if (!me?.isAdmin) {
    return (
      <Screen>
        <View className="flex-1 items-center justify-center">
          <Text className="text-sm text-text-tertiary">Admin access required.</Text>
        </View>
      </Screen>
    );
  }

  return (
    <Screen>
      <ReadingHeader title="Reports" />
      <View className="flex-1 px-6 pt-2">
        <Text className="text-[15px] leading-[22px] text-text-secondary">Open content reports.</Text>

        <View className="mt-4 flex-1">
          {reports.length > 0 ? (
            <FlashList
              data={reports}
              keyExtractor={(item: any) => item._id}
              estimatedItemSize={120}
              contentContainerStyle={{ paddingBottom: 40 }}
              onEndReached={() => {
                if (status === "CanLoadMore") {
                  loadMore(20);
                }
              }}
              onEndReachedThreshold={0.5}
              renderItem={({ item }: { item: any }) => (
                <View className="border-t border-dark-border py-5">
                  <Text className="text-sm font-semibold text-brand-300">
                    {item.targetType} · {formatDate(item.createdAt)}
                  </Text>
                  <Text className="mt-2 text-[15px] leading-[22px] text-text-primary">
                    {item.reason ?? "No reason provided"}
                  </Text>
                  <Text selectable className="mt-2 text-sm text-text-secondary">
                    Target ID: {item.targetId}
                  </Text>
                  <View className="mt-4 flex-row gap-3">
                    <Pressable
                      onPress={async () => {
                        Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                        try {
                          setResolvingId(item._id);
                          await resolve({ reportId: item._id, action: "dismiss" });
                        } catch (error) {
                          notifyError("Could not resolve", String(error));
                        } finally {
                          setResolvingId(null);
                        }
                      }}
                      className="min-h-[44px] flex-1 items-center justify-center rounded-full bg-white/10 py-2"
                      disabled={resolvingId === item._id}
                    >
                      <Text className="text-center text-[13px] font-semibold text-text-secondary">
                        Dismiss
                      </Text>
                    </Pressable>
                    {item.targetType === "user" ? (
                      <Pressable
                        onPress={() => {
                          Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                          router.push(`/profile/${item.targetId}`);
                        }}
                        className="min-h-[44px] flex-1 items-center justify-center rounded-full bg-white/15 py-2"
                      >
                        <Text className="text-center text-[13px] font-semibold text-white">
                          View profile
                        </Text>
                      </Pressable>
                    ) : (
                    <Pressable
                      onPress={() => {
                        Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                        confirmAction({
                          title: "Delete content",
                          message: "This will permanently delete the reported content.",
                          confirmLabel: "Delete",
                          destructive: true,
                          onConfirm: async () => {
                            try {
                              setResolvingId(item._id);
                              await resolve({ reportId: item._id, action: "delete" });
                            } catch (error) {
                              notifyError("Could not delete", String(error));
                            } finally {
                              setResolvingId(null);
                            }
                          },
                        });
                      }}
                      className="min-h-[44px] flex-1 items-center justify-center rounded-full bg-red-600 py-2"
                      disabled={resolvingId === item._id}
                    >
                      <Text className="text-center text-[13px] font-semibold text-white">
                        Delete
                      </Text>
                    </Pressable>
                    )}
                  </View>
                </View>
              )}
            />
          ) : (
            <Text className="text-sm text-text-tertiary">No open reports.</Text>
          )}
        </View>
      </View>
    </Screen>
  );
}
