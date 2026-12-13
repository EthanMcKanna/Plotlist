import { useDeferredValue, useEffect, useMemo, useState } from "react";
import {
  Platform,
  Pressable,
  FlatList,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { CategoryCard } from "../components/CategoryCard";
import { Ionicons } from "@expo/vector-icons";
import { useLocalSearchParams, useRouter } from "expo-router";
import * as Haptics from "expo-haptics";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { PageHeading } from "../components/PageHeading";
import { GlassPressable } from "../components/NativeGlass";
import { FacetGroupPills } from "../components/GenreExplorer";
import { api } from "../lib/plotlist/api";
import { useAction } from "../lib/plotlist/react";
import {
  FACET_DEFS,
  type FacetGroupKey,
} from "../lib/plotlist/facets";
import {
  filterFacets,
  GENRE_EXPLORER_GROUPS,
  getFacetsForGroup,
} from "../lib/genreExplorer";
import { useLoadFacetPreviews } from "../lib/useFacetPosters";
import { SHOW_BACK_BUTTON, useIsDesktopWeb, usePosterGridLayout,
  useWebPageStyle,
  WEB_PAGE_MAX_WIDTH } from "../lib/webLayout";

const TILE_GAP = 12;

// Show counts change slowly (nightly-ish ingest), so one fetch per app
// session is plenty.
let showCountCache: Map<string, number> | null = null;

export default function ExploreScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const getFacetBrowse = useAction(api.embeddings.getFacetBrowse);
  const { numColumns, itemWidth: tileWidth } = usePosterGridLayout({
    horizontalPadding: 48,
    gap: TILE_GAP,
    minColumns: 2,
    targetItemWidth: 260,
  });
  const pageStyle = useWebPageStyle(WEB_PAGE_MAX_WIDTH);
  const isDesktopWeb = useIsDesktopWeb();

  const [filter, setFilter] = useState("");
  const params = useLocalSearchParams();
  const [selectedGroup, setSelectedGroup] = useState<FacetGroupKey>(() =>
    GENRE_EXPLORER_GROUPS.find(({ key }) => key === params.group)?.key ?? "mood",
  );
  const [showCounts, setShowCounts] = useState<Map<string, number> | null>(
    showCountCache,
  );

  // The input tracks `filter` keystroke-by-keystroke; the 119-tile grid
  // follows the deferred value so typing never blocks on re-rendering it.
  const deferredFilter = useDeferredValue(filter);
  const isFiltering = deferredFilter.trim().length > 0;
  const groupFacets = useMemo(
    () => getFacetsForGroup(selectedGroup),
    [selectedGroup],
  );
  const filteredFacets = useMemo(
    () => (isFiltering ? filterFacets(FACET_DEFS, deferredFilter) : []),
    [isFiltering, deferredFilter],
  );

  useEffect(() => {
    if (showCountCache) return;
    let cancelled = false;
    getFacetBrowse({})
      .then((groups: any) => {
        if (cancelled || !Array.isArray(groups)) return;
        const counts = new Map<string, number>();
        for (const browseGroup of groups) {
          for (const facet of browseGroup?.facets ?? []) {
            if (facet?.key) counts.set(facet.key, Number(facet.showCount) || 0);
          }
        }
        showCountCache = counts;
        setShowCounts(counts);
      })
      .catch(() => {
        // Tiles render without counts; nothing else depends on this call.
      });
    return () => {
      cancelled = true;
    };
  }, [getFacetBrowse]);

  // Artwork for whichever tiles are on screen: the selected group, or the
  // cross-group filter matches while filtering.
  const visibleFacets = isFiltering ? filteredFacets : groupFacets;
  useLoadFacetPreviews(visibleFacets);

  return (
    <View className="flex-1 bg-dark-bg">
      {/* Header (band is full-bleed; inner content tracks the page column) */}
      <View
        className="pb-4 border-b border-dark-border"
        style={{ paddingTop: insets.top + 8 }}
      >
        <View className="px-6" style={pageStyle}>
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
              <PageHeading>Explore</PageHeading>
              <Text className="text-xs font-semibold text-text-tertiary">
                {FACET_DEFS.length} categories across the catalog
              </Text>
            </View>
          </View>

          <View style={styles.filterField} className="mt-4 flex-row items-center px-3">
            <Ionicons
              name="search-outline"
              size={17}
              color="#6D7484"
              accessible={false}
              accessibilityElementsHidden
              aria-hidden={true}
              importantForAccessibility="no"
            />
            <TextInput
              value={filter}
              onChangeText={setFilter}
              placeholder="Filter categories"
              placeholderTextColor="#8993A6"
              accessibilityLabel="Filter categories"
              className="ml-2 min-w-0 flex-1 py-2.5 text-[16px] text-text-primary"
              autoCorrect={false}
              autoCapitalize="none"
              // Desktop web: filtering is keyboard-first, so the field is
              // ready on arrival and Escape clears it.
              autoFocus={isDesktopWeb}
              {...(Platform.OS === "web"
                ? {
                    onKeyPress: (event: { nativeEvent: { key: string } }) => {
                      if (event.nativeEvent.key === "Escape") setFilter("");
                    },
                  }
                : null)}
            />
            {filter.length > 0 ? (
              <Pressable
                onPress={() => setFilter("")}
                hitSlop={8}
                accessibilityRole="button"
                accessibilityLabel="Clear filter"
                className="active:opacity-70"
              >
                <Ionicons name="close-circle" size={18} color="#6D7484" />
              </Pressable>
            ) : null}
          </View>
        </View>
      </View>

      {/* Group navigation (hidden while a filter cuts across groups) */}
      {!isFiltering ? (
        <FacetGroupPills
          selected={selectedGroup}
          onSelect={setSelectedGroup}
          style={styles.groupPills}
        />
      ) : null}

      <View style={pageStyle} className="flex-1 px-6">
        <FlatList
          key={`${numColumns}-${isFiltering ? "filter" : selectedGroup}`}
          data={visibleFacets}
          keyExtractor={(item) => item.key}
          renderItem={({ item }) => (
            <CategoryCard facet={item} count={showCounts?.get(item.key)} width={tileWidth} />
          )}
          numColumns={numColumns}
          initialNumToRender={5}
          windowSize={3}
          columnWrapperStyle={{ gap: TILE_GAP }}
          contentContainerStyle={{ paddingBottom: insets.bottom + 40, paddingTop: 14, gap: TILE_GAP }}
          keyboardShouldPersistTaps="handled"
          automaticallyAdjustKeyboardInsets
          ListHeaderComponent={
            <Text className="text-[13px] font-semibold text-text-secondary">
              {isFiltering ? `${filteredFacets.length} ${filteredFacets.length === 1 ? "match" : "matches"}`
                : `${groupFacets.length} categories`}
            </Text>
          }
          ListEmptyComponent={
            <View className="items-center px-4 py-16">
              <Text className="text-[16px] font-bold text-text-primary">No categories match</Text>
              <Text className="mt-2 text-center text-[13px] leading-5 text-text-tertiary">
                Try a mood, genre or format.
              </Text>
            </View>
          }
        />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  filterField: {
    backgroundColor: "rgba(255,255,255,0.055)",
    borderColor: "rgba(255,255,255,0.08)",
    borderRadius: 16,
    borderWidth: 1,
    minHeight: 50,
  },
  groupPills: {
    paddingTop: 12,
  },
});
