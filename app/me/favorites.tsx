import { ShimmerBlock } from "../../components/ShowDetailSkeleton";
import { ReadingHeader } from "../../components/ReadingHeader";
import { PrimaryButton } from "../../components/PrimaryButton";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Platform, Pressable, Text, TextInput, View } from "react-native";
import * as Haptics from "expo-haptics";
import { Ionicons } from "@expo/vector-icons";
import { useMutation, useQuery } from "../../lib/plotlist/react";
import { useRouter } from "expo-router";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import Animated, {
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
} from "react-native-reanimated";

import { HorizontalRail } from "../../components/HorizontalRail";
import { Screen } from "../../components/Screen";
import { Poster } from "../../components/Poster";
import { api } from "../../lib/plotlist/api";
import { notifyError } from "../../lib/dialogs";
import type { Id } from "../../lib/plotlist/types";

const MAX_SHOWS = 4;
const SLOT_GAP = 12;
// Library statuses that mean "you've actually watched this" (legacy
// `completed` rows are still possible until they're migrated).
const FAVORITE_CANDIDATE_STATUSES = new Set(["watching", "caught_up", "finished", "completed"]);

type ShowInfo = { _id: Id<"shows">; title: string; posterUrl: string | null };

function DraggableFavoriteShow({
  show,
  index,
  totalCount,
  width,
  onRemove,
  onDragEnd,
}: {
  show: ShowInfo;
  index: number;
  totalCount: number;
  width: number;
  onRemove: (id: Id<"shows">) => void;
  onDragEnd: (from: number, to: number) => void;
}) {
  const translateX = useSharedValue(0);
  const scale = useSharedValue(1);
  const isDragging = useSharedValue(false);

  const pan = Gesture.Pan()
    .activateAfterLongPress(200)
    .onStart(() => {
      isDragging.value = true;
      scale.value = withSpring(1.08);
      runOnJS(Haptics.impactAsync)(Haptics.ImpactFeedbackStyle.Medium);
    })
    .onUpdate((e) => {
      translateX.value = e.translationX;
    })
    .onEnd((e) => {
      const movedSlots = Math.round(e.translationX / (width + SLOT_GAP));
      const toIndex = Math.max(0, Math.min(totalCount - 1, index + movedSlots));
      if (toIndex !== index) {
        runOnJS(onDragEnd)(index, toIndex);
      }
      translateX.value = withSpring(0);
      scale.value = withSpring(1);
      isDragging.value = false;
    })
    .onFinalize(() => {
      translateX.value = withSpring(0);
      scale.value = withSpring(1);
      isDragging.value = false;
    });

  const animatedStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: translateX.value }, { scale: scale.value }],
    zIndex: isDragging.value ? 100 : 0,
  }));

  return (
    <GestureDetector gesture={pan}>
      <Animated.View
        // marginRight lives in style, not className — NativeWind classes are
        // dropped from Reanimated components in release web builds.
        style={[animatedStyle, { width, paddingTop: 6 }]}
      >
        <Pressable
          onPress={() => onRemove(show._id)}
          accessibilityRole="button"
          accessibilityLabel={`Remove ${show.title} from favorites`}
          {...(Platform.OS === "web" ? { title: `Remove ${show.title} from favorites` } : null)}
        >
          <View>
            <Poster uri={show.posterUrl} width={width} alt={show.title} />
            <View
              className="absolute items-center justify-center rounded-full bg-black/80"
              style={{ width: 24, height: 24, top: -6, right: -6 }}
            >
              <Ionicons name="close" size={14} color="#fff" />
            </View>
          </View>
        </Pressable>
        <Text className="mt-2 text-[12px] font-medium leading-4 text-text-secondary" numberOfLines={2}>
          {show.title}
        </Text>
      </Animated.View>
    </GestureDetector>
  );
}

export default function FavoritesScreen() {
  const [shelfWidth, setShelfWidth] = useState(0);
  const width = Math.min(110, Math.floor((shelfWidth - SLOT_GAP * (MAX_SHOWS - 1)) / MAX_SHOWS));
  const router = useRouter();
  const me = useQuery(api.users.me);
  const updateProfile = useMutation(api.users.updateProfile);

  const [selectedShowIds, setSelectedShowIds] = useState<Id<"shows">[]>([]);
  const [searchText, setSearchText] = useState("");
  const [saving, setSaving] = useState(false);
  const [initialized, setInitialized] = useState(false);

  useEffect(() => {
    if (me && !initialized) {
      setSelectedShowIds(me.favoriteShowIds ?? []);
      setInitialized(true);
    }
  }, [me, initialized]);

  const searchResults = useQuery(
    api.shows.search,
    searchText.length >= 2 ? { text: searchText, limit: 12 } : "skip",
  );

  // One fetch of the whole library (the server only parses `status`, so
  // extra args just forked the cache key), sharing the `{}` entry other
  // screens already hold; shows the user has actually watched — watching,
  // caught up, or finished — are the favorite candidates.
  const libraryStates = useQuery(api.watchStates.listForUser, me ? {} : "skip");

  const watchedShowIds = useMemo(
    () =>
      ((libraryStates ?? []) as { showId: Id<"shows">; status: string }[])
        .filter((state) => FAVORITE_CANDIDATE_STATUSES.has(state.status))
        .map((state) => state.showId),
    [libraryStates],
  );

  const libraryShows = useQuery(
    api.users.getShowsById,
    watchedShowIds.length > 0 ? { showIds: watchedShowIds.slice(0, 30) } : "skip",
  );

  const selectedShowDetails = useQuery(
    api.users.getShowsById,
    selectedShowIds.length > 0 ? { showIds: selectedShowIds } : "skip",
  );

  const showsToDisplay = useMemo(() => {
    if (searchText.length >= 2) return searchResults ?? [];
    return libraryShows ?? [];
  }, [searchText, searchResults, libraryShows]);

  const showCacheRef = useRef(
    new Map<string, { _id: Id<"shows">; title: string; posterUrl: string | null }>(),
  );

  if (selectedShowDetails) {
    for (const show of selectedShowDetails) {
      showCacheRef.current.set(String(show._id), show);
    }
  }
  for (const show of showsToDisplay) {
    showCacheRef.current.set(String(show._id), show as any);
  }

  const selectedShowsForDisplay = useMemo(() => {
    return selectedShowIds
      .map((id) => showCacheRef.current.get(String(id)))
      .filter((s): s is { _id: Id<"shows">; title: string; posterUrl: string | null } => !!s);
    // Re-derive when query data or local IDs change
  }, [selectedShowIds, selectedShowDetails, showsToDisplay]);

  const selectedShowIdSet = useMemo(() => new Set(selectedShowIds.map(String)), [selectedShowIds]);

  const toggleShow = useCallback((showId: Id<"shows">) => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    setSelectedShowIds((prev) => {
      if (prev.some((id) => String(id) === String(showId))) {
        return prev.filter((id) => String(id) !== String(showId));
      }
      if (prev.length >= MAX_SHOWS) {
        Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning);
        return prev;
      }
      return [...prev, showId];
    });
  }, []);

  const handleReorder = useCallback((fromIndex: number, toIndex: number) => {
    setSelectedShowIds((prev) => {
      const next = [...prev];
      const [moved] = next.splice(fromIndex, 1);
      next.splice(toIndex, 0, moved);
      return next;
    });
  }, []);

  const isDirty = useMemo(() => {
    if (!me) return false;
    const origShows = (me.favoriteShowIds ?? []).map(String).join(",");
    const currShows = selectedShowIds.map(String).join(",");
    return origShows !== currShows;
  }, [me, selectedShowIds]);

  const handleSave = async () => {
    if (!isDirty || saving) return;
    setSaving(true);
    try {
      await updateProfile({
        favoriteShowIds: selectedShowIds,
      });
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      router.back();
    } catch (error) {
      notifyError("Could not save", String(error));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Screen scroll>
      <ReadingHeader title="Favorites" />
      <View className="px-6 pb-10 pt-3">
        <View className="flex-row items-center gap-4">
          <Text className="flex-1 text-[16px] leading-[22px] text-text-secondary">
            Choose up to four shows for your profile.
          </Text>
          <Text className="text-base font-semibold tabular-nums text-brand-300">
            {selectedShowIds.length} / {MAX_SHOWS}
          </Text>
        </View>
        <View
          onLayout={(event) => setShelfWidth(event.nativeEvent.layout.width)}
          className="mt-5 flex-row"
          style={{ gap: SLOT_GAP }}
        >
          {width > 0 && (
            <>
              {selectedShowsForDisplay.map((show, i) => (
                <DraggableFavoriteShow
                  key={show._id}
                  show={show}
                  index={i}
                  width={width}
                  totalCount={selectedShowsForDisplay.length}
                  onRemove={toggleShow}
                  onDragEnd={handleReorder}
                />
              ))}
              {Array.from(
                { length: Math.max(0, MAX_SHOWS - selectedShowsForDisplay.length) },
                (_, i) => (
                  <View
                    key={i}
                    className="mt-1.5 items-center justify-center rounded-lg bg-white/5"
                    style={{ width, height: Math.round(width * 1.5) }}
                  >
                    <Text className="text-[24px] font-semibold tabular-nums text-text-tertiary">
                      {i + selectedShowsForDisplay.length + 1}
                    </Text>
                  </View>
                ),
              )}
            </>
          )}
        </View>
        {selectedShowsForDisplay.length > 0 && (
          <Text className="mt-3 text-sm text-text-secondary">
            {selectedShowsForDisplay.length > 1 ? "Hold and drag to reorder. " : ""}Tap a cover to
            remove it.
          </Text>
        )}
        <View className="mt-7">
          <View className="min-h-[48px] flex-row items-center gap-2 border-b border-dark-border py-2.5">
            <Ionicons name="search" size={18} color="#8993A6" />
            <TextInput
              className="min-w-0 flex-1 text-[16px] text-text-primary"
              accessibilityLabel="Search shows"
              placeholder="Search shows"
              placeholderTextColor="#8993A6"
              value={searchText}
              onChangeText={setSearchText}
              autoCapitalize="none"
              autoCorrect={false}
            />
            {searchText.length > 0 ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Clear search"
                hitSlop={12}
                onPress={() => setSearchText("")}
              >
                <Ionicons name="close-circle" size={18} color="#8993A6" />
              </Pressable>
            ) : null}
          </View>

          <Text
            accessibilityRole="header"
            className="mb-4 mt-6 text-xl font-bold tracking-tight text-text-primary"
          >
            {searchText.length >= 2 ? "Search results" : "From your library"}
          </Text>
          {(
            searchText.length >= 2
              ? searchResults === undefined
              : libraryStates === undefined || (watchedShowIds.length > 0 && libraryShows === undefined)
          ) ? (
            <View className="flex-row gap-3 overflow-hidden">
              {[0, 1, 2, 3].map((i) => (
                <ShimmerBlock key={i} width={92} height={138} radius={8} />
              ))}
            </View>
          ) : showsToDisplay.length ? (
            <HorizontalRail accessibilityLabel="Shows to pick from">
              {showsToDisplay.map((show: any) => {
                const checked = selectedShowIdSet.has(String(show._id));
                return (
                  <Pressable
                    key={show._id}
                    accessibilityRole="checkbox"
                    accessibilityLabel={show.title}
                    accessibilityState={{ checked }}
                    disabled={saving || !initialized}
                    onPress={() => toggleShow(show._id)}
                    className="mr-3 w-[92px] active:opacity-75"
                  >
                    <Poster uri={show.posterUrl} width={92} />
                    {checked && (
                      <View className="absolute right-1 top-1 h-7 w-7 items-center justify-center rounded-full bg-white">
                        <Ionicons name="checkmark" size={18} color="#0D0F14" />
                      </View>
                    )}
                    <Text
                      className="mt-2 text-[13px] font-medium leading-[17px] text-text-secondary"
                      numberOfLines={2}
                    >
                      {show.title}
                    </Text>
                  </Pressable>
                );
              })}
            </HorizontalRail>
          ) : (
            <Text className="text-[15px] leading-[22px] text-text-secondary">
              {searchText.length >= 2
                ? "No shows found"
                : "Search for a show or start tracking one to pick favorites."}
            </Text>
          )}
        </View>
        <PrimaryButton
          className="mt-8"
          label="Save favorites"
          onPress={handleSave}
          disabled={!isDirty}
          loading={saving}
        />
      </View>
    </Screen>
  );
}
