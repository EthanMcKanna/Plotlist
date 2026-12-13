import { useRef, useState } from "react";
import { ActivityIndicator, Modal, Pressable, ScrollView, StyleSheet, Switch, Text, TextInput, View } from "react-native";
import * as Haptics from "expo-haptics";
import { Ionicons } from "@expo/vector-icons";
import { useAccent } from "../lib/appearanceStore";
import { getUserFacingApiErrorMessage } from "../lib/api/client";
import { api } from "../lib/plotlist/api";
import { useQueryState } from "../lib/plotlist/react";
import { useIsDesktopWeb, useWebSheetStyle } from "../lib/webLayout";
import { Poster } from "./Poster";
import { ShimmerBlock } from "./ShowDetailSkeleton";
import { StarRating } from "./StarRating";

type Draft = { rating: number; reviewText: string; spoiler: boolean };
type Props = {
  visible: boolean;
  showId: string;
  title: string;
  posterUrl?: string | null;
  existing?: Partial<Draft>;
  preview?: boolean;
  onClose: () => void;
  onSubmit: (draft: Draft) => Promise<void>;
};

// Mounted for this viewer and show only. Closing the sheet preserves unsent edits.
export function ReviewComposer({ visible, showId, title, posterUrl, existing, preview, onClose, onSubmit }: Props) {
  const accent = useAccent();
  const desktop = useIsDesktopWeb();
  const width = useWebSheetStyle(560);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [saving, setSaving] = useState(false);
  const submitting = useRef(false);
  const [error, setError] = useState<string>();
  // A viewer's previous review might be beyond the last page we've loaded.
  const lookup = useQueryState(api.reviews.getMyShowReview, visible && !preview && !existing ? { showId } : "skip");
  const original = existing ?? lookup.data;
  const value = draft ?? {
    rating: original?.rating ?? 0,
    reviewText: original?.reviewText ?? "",
    spoiler: original?.spoiler ?? false,
  };
  const canPost = value.rating >= 0.5 && !!value.reviewText.trim() && !saving;
  function change(patch: Partial<Draft>) {
    setError(undefined);
    setDraft(current => ({ ...(current ?? value), ...patch }));
  }
  async function save() {
    if (submitting.current || !canPost) return;
    submitting.current = true;
    setSaving(true);
    setError(undefined);
    try {
      await onSubmit({ ...value, reviewText: value.reviewText.trim() });
      setDraft(null);
      onClose();
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    } catch (e) {
      setError(getUserFacingApiErrorMessage(e) ?? "Couldn’t save your review. Your draft is here. Try again.");
    } finally {
      submitting.current = false;
      setSaving(false);
    }
  }
  const close = () => { if (!submitting.current) onClose(); };
  return (
    <Modal visible={visible} onRequestClose={close} transparent={desktop}
      animationType={desktop ? "fade" : "slide"} presentationStyle={desktop ? "overFullScreen" : "pageSheet"}>
      <View style={{ flex: 1, backgroundColor: desktop ? "rgba(0,0,0,0.65)" : "#0D0F14", justifyContent: "center" }}>
        {desktop && <Pressable style={StyleSheet.absoluteFill} accessible={false} onPress={close} />}
        <View style={[{ flex: 1, backgroundColor: "#0D0F14" }, width, desktop && { maxHeight: 620, borderRadius: 24 }]}>
          <View className="flex-row items-center justify-between px-5 py-2">
            <Pressable accessibilityRole="button" accessibilityLabel="Close review" disabled={saving}
              className="h-11 w-11 justify-center" onPress={close}>
              <Ionicons name="close" color="#DDE1EB" size={25} />
            </Pressable>
            <Text className="text-[16px] font-semibold text-text-primary">{original ? "Edit review" : "Write a review"}</Text>
            <Pressable accessibilityRole="button" onPress={save} disabled={!canPost}
              className="h-11 min-w-[44px] items-end justify-center">
              {saving ? <ActivityIndicator color={accent.ramp[300]} /> : (
                <Text className="text-[17px] font-semibold" style={{ color: canPost ? accent.ramp[300] : "#8993A6" }}>
                  {original ? "Save" : "Post"}
                </Text>
              )}
            </Pressable>
          </View>
          {error && <Text accessibilityRole="alert" className="px-6 pb-2 text-[15px] text-red-300">{error}</Text>}
          <ScrollView automaticallyAdjustKeyboardInsets keyboardShouldPersistTaps="handled" keyboardDismissMode="interactive"
            contentContainerStyle={{ paddingHorizontal: 24, paddingTop: 12, paddingBottom: 48 }}>
            <View className="mb-5 flex-row items-center gap-4">
              <Poster uri={posterUrl} width={58} />
              <View className="flex-1">
                <Text className="text-[25px] font-bold leading-[30px] tracking-tight text-text-primary">{title}</Text>
                <Text className="mt-1 text-[14px] text-text-secondary">Series review</Text>
              </View>
            </View>
            {lookup.isLoading && !draft ? <ShimmerBlock width="100%" height={80} radius={8} /> :
              lookup.isError && !draft ? (
                <Pressable accessibilityRole="button" onPress={lookup.refetch} className="py-5">
                  <Text className="text-[16px] text-brand-300">Couldn’t check for an earlier review. Try again</Text>
                </Pressable>
              ) : (
              <>
                <View className="items-center border-y border-dark-border py-4" pointerEvents={saving ? "none" : "auto"}>
                  <StarRating value={value.rating} size={34} onChange={rating => change({ rating })} />
                  <Text accessibilityLiveRegion="polite" className="mt-1 text-[13px] text-text-secondary">
                    {value.rating ? `${value.rating} out of 5` : "Tap a star twice for a half star"}
                  </Text>
                </View>
                <View className="flex-row items-center justify-between gap-3 py-3">
                  <Text className="flex-1 text-[16px] text-text-primary">Contains spoilers</Text>
                  <Switch accessibilityLabel="Contains spoilers" value={value.spoiler} disabled={saving}
                    trackColor={{ true: accent.ramp[500] }} onValueChange={spoiler => change({ spoiler })} />
                </View>
                <TextInput
                  multiline scrollEnabled={false} editable={!saving} accessibilityLabel="Review text"
                  value={value.reviewText} onChangeText={reviewText => change({ reviewText })}
                  placeholder="What stayed with you?" placeholderTextColor="#8993A6"
                  className="text-[18px] text-text-primary" maxLength={Math.max(5000, original?.reviewText?.length ?? 0)}
                  style={{ minHeight: 168, paddingVertical: 12, textAlignVertical: "top", lineHeight: 27 }}
                />
                {value.reviewText.length > 4400 && <Text className="text-right text-sm text-text-secondary">
                  {value.reviewText.length} / {Math.max(5000, original?.reviewText?.length ?? 0)}
                </Text>}
              </>
            )}
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}
