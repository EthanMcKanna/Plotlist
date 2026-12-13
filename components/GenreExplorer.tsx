import { useMemo, useRef, useState } from "react";
import {
  FlatList,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";
import * as Haptics from "expo-haptics";

import { CATEGORY_WIDTH, CategoryCard } from "./CategoryCard";
import { HomeSectionHeader } from "./HomeSectionHeader";
import { HorizontalRail, RailArrowsBox } from "./HorizontalRail";
import { useAccent } from "../lib/appearanceStore";
import {
  GENRE_EXPLORER_GROUPS,
  getFacetsForGroup,
  getGenreExplorerGroup,
  withAlpha,
} from "../lib/genreExplorer";
import { useLoadFacetPreviews } from "../lib/useFacetPosters";
import { useIsDesktopWeb } from "../lib/webLayout";
import { type FacetDef, type FacetGroupKey } from "../lib/plotlist/facets";

// Horizontal row of facet-group pills (icon + title, tinted by the group
// accent when active). Shared between the search page explorer and /explore
// so group navigation looks identical everywhere.
export function FacetGroupPills({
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
        style={[
          styles.pill,
          {
            backgroundColor: isActive
              ? withAlpha(candidate.accent, 0.16)
              : "rgba(255,255,255,0.06)",
            borderColor: isActive
              ? withAlpha(candidate.accent, 0.55)
              : "rgba(255,255,255,0.09)",
          },
        ]}
        className="active:opacity-75"
      >
        <Ionicons
          name={candidate.icon}
          size={13}
          color={isActive ? candidate.accent : "#9BA1B0"}
          accessible={false}
          accessibilityElementsHidden
          aria-hidden={true}
          importantForAccessibility="no"
        />
        <Text
          className="text-[13px] font-semibold"
          style={{ color: isActive ? candidate.accent : "#9BA1B0" }}
        >
          {candidate.title}
        </Text>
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

function renderCategory({ item }: { item: FacetDef }) {
  return <CategoryCard facet={item} />;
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

      <FacetGroupPills selected={selectedGroup} onSelect={setSelectedGroup} />

      <RailArrowsBox>
        <FlatList
          horizontal
          key={selectedGroup}
          data={facets}
          renderItem={renderCategory}
          keyExtractor={(item) => item.key}
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.cardRow}
          getItemLayout={(_, index) => ({
            index, length: CATEGORY_WIDTH + 12, offset: index * (CATEGORY_WIDTH + 12),
          })}
          initialNumToRender={4}
          maxToRenderPerBatch={4}
          windowSize={3}
          accessibilityLabel={`${group.title} categories`}
        />
      </RailArrowsBox>
    </View>
  );
}

const styles = StyleSheet.create({
  cardRow: {
    paddingHorizontal: 24,
    paddingTop: 12,
    gap: 12,
  },
  pill: {
    alignItems: "center",
    borderRadius: 999,
    borderWidth: StyleSheet.hairlineWidth,
    flexDirection: "row",
    gap: 6,
    marginRight: 8,
    minHeight: 42,
    paddingHorizontal: 12,
    paddingVertical: 7,
  },
  pillRow: {
    paddingHorizontal: 24,
    paddingTop: 6,
  },
  pillScroller: {
    flexGrow: 0,
    flexShrink: 0,
  },
});
