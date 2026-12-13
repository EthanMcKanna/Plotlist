import { useMemo, useRef, useState } from "react";
import {
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import * as Haptics from "expo-haptics";

import { CategoryRail } from "./CategoryRow";
import { HomeSectionHeader } from "./HomeSectionHeader";
import { HorizontalRail } from "./HorizontalRail";
import { useAccent } from "../lib/appearanceStore";
import {
  GENRE_EXPLORER_GROUPS,
  getFacetsForGroup,
  getGenreExplorerGroup,
} from "../lib/genreExplorer";
import { useLoadFacetPreviews } from "../lib/useFacetPosters";
import { useIsDesktopWeb } from "../lib/webLayout";
import { type FacetGroupKey } from "../lib/plotlist/facets";

// Keep the chosen group in view when navigating from Search to Explore.
export function FacetGroupTabs({
  selected,
  onSelect,
  style,
}: {
  selected: FacetGroupKey;
  onSelect: (key: FacetGroupKey) => void;
  style?: object;
}) {
  const isDesktopWeb = useIsDesktopWeb();
  const scroll = useRef<ScrollView>(null);
  const initialGroup = useRef<FacetGroupKey | null>(selected);
  // Subscribe to accent changes; the brand-accented group resolves through
  // getGenreExplorerGroup below.
  useAccent();
  const pills = GENRE_EXPLORER_GROUPS.map((rawGroup) => {
    const candidate = getGenreExplorerGroup(rawGroup.key);
    const isActive = candidate.key === selected;
    return (
      <Pressable
        key={candidate.key}
        onPress={() => {
          Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
          onSelect(candidate.key);
        }}
        accessibilityRole="button"
        accessibilityState={{ selected: isActive }}
        aria-pressed={Platform.OS === "web" ? isActive : undefined}
        onLayout={(event) => {
          if (initialGroup.current !== candidate.key) return;
          initialGroup.current = null;
          const x = event.nativeEvent.layout.x;
          if (x > 24) scroll.current?.scrollTo({ x: x - 24, animated: false });
        }}
        accessibilityLabel={`Show ${candidate.title} categories`}
        style={styles.tab}
        className="active:opacity-60 hover:opacity-75"
      >
        <Text className="text-[15px] font-semibold" style={{ color: isActive ? "#F1F3F7" : "#9BA1B0" }}>
          {candidate.title}
        </Text>
        {isActive && <View style={[styles.line, { backgroundColor: candidate.accent }]} />}
      </Pressable>
    );
  });

  if (isDesktopWeb) {
    // Desktop web gets hover paging arrows when the pill row overflows. The
    // rail's wrapper View sizes to content, so the pillScroller height
    // constraint below isn't needed there.
    return (
      <HorizontalRail
        scrollRef={scroll}
        accessibilityLabel="Category groups"
        contentContainerStyle={[styles.pillRow, style]}
      >
        {pills}
      </HorizontalRail>
    );
  }

  return (
    <ScrollView
      ref={scroll}
      horizontal
      showsHorizontalScrollIndicator={false}
      // Never compete for height with a sibling vertical ScrollView (both
      // default to flexGrow: 1 inside a flex column).
      style={styles.pillScroller}
      contentContainerStyle={[styles.pillRow, style]}
      accessibilityLabel="Category groups"
    >
      {pills}
    </ScrollView>
  );
}

export function GenreExplorer() {
  const [selectedGroup, setSelectedGroup] = useState<FacetGroupKey>("mood");

  // Subscribe to accent changes so the brand-accented group's resolved color
  // (via getGenreExplorerGroup) stays live.
  useAccent();
  const group = getGenreExplorerGroup(selectedGroup);
  const facets = useMemo(() => getFacetsForGroup(selectedGroup), [selectedGroup]);

  useLoadFacetPreviews(facets);

  return (
    <View className="mt-5">
      <HomeSectionHeader
        kicker="Explore"
        title="Moods & genres"
        accent={group.accent}
        actionLabel="Explore all"
        actionHref={{ pathname: "/explore", params: { group: selectedGroup } }}
      />

      <FacetGroupTabs selected={selectedGroup} onSelect={setSelectedGroup} />

      <CategoryRail key={selectedGroup} facets={facets} label={`${group.title} categories`} />
    </View>
  );
}

const styles = StyleSheet.create({
  tab: { justifyContent: "center", minHeight: 44, paddingVertical: 9 },
  line: { position: "absolute", bottom: 0, left: 0, right: 0, height: 2, borderRadius: 1 },
  pillRow: { paddingHorizontal: 24, gap: 20, paddingBottom: 6 },
  pillScroller: {
    flexGrow: 0,
    flexShrink: 0,
  },
});
