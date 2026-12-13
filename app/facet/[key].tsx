import { useCallback, useMemo, useState } from "react";
import {
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { discoveryChoices } from "../../lib/plotlist/discoveryFacets";
import { DiscoveryFilters } from "../../components/DiscoveryFilters";
import { useAccent } from "../../lib/appearanceStore";
import { resizeTmdbImageUrl } from "../../lib/tmdbImages";
import { PageHeading } from "../../components/PageHeading";
import { FlashList } from "../../components/FlashList";
import { Image } from "expo-image";
import { LinearGradient } from "expo-linear-gradient";
import { Ionicons } from "@expo/vector-icons";
import { useActionQuery } from "../../lib/plotlist/react";
import { useLocalSearchParams, useRouter } from "expo-router";
import * as Haptics from "expo-haptics";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { GlassPressable } from "../../components/NativeGlass";
import { LinkPressable } from "../../components/LinkPressable";
import { PageTitle } from "../../components/PageTitle";
import { Poster } from "../../components/Poster";
import { api } from "../../lib/plotlist/api";
import { facetByKey, FACET_GROUPS } from "../../lib/plotlist/facets";
import { getGenreExplorerGroup } from "../../lib/genreExplorer";
import { seedShowPreview } from "../../lib/showPreview";
import { SHOW_BACK_BUTTON, usePosterGridLayout,
  useIsWideLayout,
  useWebPageStyle,
  WEB_PAGE_MAX_WIDTH } from "../../lib/webLayout";

const GAP = 12;

type FacetItem = {
  _id: string;
  score: number;
  facetKeys?: string[];
  show: {
    _id: string;
    title: string;
    year?: number | null;
    overview?: string | null;
    posterUrl?: string | null;
    backdropUrl?: string | null;
    tmdbVoteAverage?: number | null;
  } & Record<string, unknown>;
};

export function splitFacetFeature(items: FacetItem[]): {
  hero: FacetItem | null;
  rest: FacetItem[];
} {
  // The hero needs backdrop art; the ranking already leads with the facet's
  // defining shows, so take the first of the top 5 that can carry the card.
  const hero =
    items
      .slice(0, 5)
      .find((item) => item.show?.backdropUrl && item.show?.title) ?? null;
  return {
    hero,
    rest: hero ? items.filter((item) => item._id !== hero._id) : items,
  };
}

function GridSkeleton() {
  const { numColumns, itemWidth } = usePosterGridLayout({
    horizontalPadding: 48,
    gap: GAP,
    minColumns: 3,
    targetItemWidth: 150,
  });
  const pageStyle = useWebPageStyle(WEB_PAGE_MAX_WIDTH);
  return (
    <View className="flex-1 px-6 pt-5" style={pageStyle}>
      <View className="mb-5 h-[214px] rounded-[20px] bg-dark-elevated" />
      <View className="flex-row flex-wrap">
        {Array.from({ length: 9 }, (_, index) => (
          <View
            key={index}
            style={{
              width: itemWidth,
              marginRight: index % numColumns === numColumns - 1 ? 0 : GAP,
              marginBottom: GAP + 8,
            }}
          >
            <View
              className="rounded-xl bg-dark-elevated"
              style={{ height: itemWidth * 1.5 }}
            />
            <View className="mt-2 h-3 w-4/5 rounded bg-dark-elevated" />
          </View>
        ))}
      </View>
    </View>
  );
}

// Category screen fed by the recs v2 facet index (show_facets in D1); every
// item is a local show, so taps navigate directly with a seeded query cache.
export default function FacetScreen() {
  const params = useLocalSearchParams();
  const router = useRouter();
  useAccent();
  const wide = useIsWideLayout();
  const [filter, setFilter] = useState({ category: "", key: "" });
  const insets = useSafeAreaInsets();
  const facetKey = typeof params.key === "string" ? params.key : "";
  const facet = facetByKey(facetKey);
  const group = facet ? getGenreExplorerGroup(facet.group) : null;
  const { numColumns, itemWidth } = usePosterGridLayout({
    horizontalPadding: 48,
    gap: GAP,
    minColumns: 3,
    targetItemWidth: 150,
  });
  const pageStyle = useWebPageStyle(WEB_PAGE_MAX_WIDTH);

  // Cached: backing out of a show to the same facet paints from cache.
  const facetShowsQuery = useActionQuery(
    api.embeddings.getFacetShows,
    facet ? { facetKey: facet.key, limit: 60 } : "skip",
  );
  const items = useMemo<FacetItem[]>(() => {
    const result = facetShowsQuery.data as { items?: unknown } | undefined;
    const nextItems = Array.isArray(result?.items) ? result.items : [];
    return nextItems.filter((item: FacetItem) =>
      item?.show?._id && !item.show._id.startsWith("optimistic:") && item.show.posterUrl,
    );
  }, [facetShowsQuery.data]);
  const isLoading = Boolean(facet) && facetShowsQuery.isLoading;

  const choices = useMemo(() => [
    { key: "", title: "All", count: items.length },
    ...discoveryChoices(items, 3, 7),
  ], [items]);
  const selected = filter.category === facetKey && choices.some((entry) => entry.key === filter.key)
    ? filter.key : "";
  const { hero, rest } = useMemo(() => splitFacetFeature(
    selected ? items.filter((item) => item.facetKeys?.includes(selected)) : items,
  ), [items, selected]);

  // Press side effect only — seeds the show query so the detail hero paints
  // immediately; the LinkPressable owns the navigation.
  const seedShow = useCallback((item: FacetItem) => {
    const show = item?.show;
    const showId = show?._id;
    if (!showId) return;
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    seedShowPreview(showId, show);
  }, []);

  const renderItem = useCallback(
    ({ item, index }: { item: FacetItem; index: number }) => {
      const isLastInRow = index % numColumns === numColumns - 1;
      const detail = item.facetKeys?.find((key) => key !== selected && facetByKey(key));
      return (
        <View
          style={{
            width: itemWidth,
            marginRight: isLastInRow ? 0 : GAP,
            marginBottom: GAP,
          }}
        >
          <LinkPressable
            href={`/show/${item.show._id}`}
            onPress={() => seedShow(item)}
            accessibilityRole="button"
            accessibilityLabel={`Open ${item.show.title}`}
            className="active:opacity-80 hover:opacity-90 web:transition-opacity"
          >
            <Poster
              uri={item.show.posterUrl ?? undefined}
              width={itemWidth}
              alt={item.show.title}
            />
            <Text
              className="mt-2 text-[13px] font-semibold leading-[18px] text-text-primary"
              numberOfLines={2}
            >
              {item.show.title}
            </Text>
            {detail || item.show.year ? (
              <Text numberOfLines={2} className="mt-0.5 text-[12px] leading-[16px] text-text-tertiary">
                {[item.show.year, detail && facetByKey(detail)?.title].filter(Boolean).join(" · ")}
              </Text>
            ) : null}
          </LinkPressable>
        </View>
      );
    },
    [seedShow, itemWidth, numColumns, selected],
  );

  const listHeader = useMemo(() => {
    if (!hero || !group) return null;
    return (
      <View className="pb-5">
        <LinkPressable
          href={`/show/${hero.show._id}`}
          onPress={() => seedShow(hero)}
          accessibilityRole="button"
          accessibilityLabel={`Open ${hero.show.title}, featured in ${facet?.title}`}
          style={[styles.heroCard, wide && styles.wideHero]}
          className="active:opacity-90 hover:opacity-90 web:transition-opacity"
        >
          <Image
            source={{ uri: resizeTmdbImageUrl(hero.show.backdropUrl, wide ? "w1280" : "w780") ?? undefined }}
            recyclingKey={hero._id}
            style={StyleSheet.absoluteFill}
            contentFit="cover"
            contentPosition={wide ? { top: "30%" } : "center"}
            cachePolicy="memory-disk"
            transition={220}
          />
          <LinearGradient
            colors={["transparent", "rgba(13,15,20,0.55)", "rgba(13,15,20,0.94)"]}
            start={{ x: 0.5, y: 0 }}
            end={{ x: 0.5, y: 1 }}
            style={StyleSheet.absoluteFill}
          />
          <View style={[styles.heroContent, wide && { maxWidth: 590 }]}>
            <View
              style={[styles.heroBadge, { backgroundColor: group.accent }]}
            >
              <Ionicons
                name="star"
                size={10}
                color="#0D0F14"
                accessible={false}
                accessibilityElementsHidden
                aria-hidden={true}
                importantForAccessibility="no"
              />
              <Text className="text-[10px] font-black uppercase text-text-inverse">
                Top pick
              </Text>
            </View>
            <Text
              className="mt-2 text-[22px] font-black leading-[26px] text-text-primary"
              numberOfLines={2}
            >
              {hero.show.title}
            </Text>
            <Text numberOfLines={1} className="mt-1 text-[13px] font-semibold text-text-secondary">
              {[hero.show.year, ...(hero.facetKeys ?? []).filter((key) => key !== selected)
                .slice(0, 2).map((key) => facetByKey(key)?.title)].filter(Boolean).join(" · ")}
            </Text>
            {hero.show.overview ? (
              <Text numberOfLines={2} className="mt-2 text-[13px] leading-[18px] text-text-primary">
                {hero.show.overview}
              </Text>
            ) : null}
          </View>
        </LinkPressable>
      </View>
    );
  }, [facet?.title, group, seedShow, hero, selected, wide]);

  if (!facet || !group) {
    return (
      <View className="flex-1 bg-dark-bg items-center justify-center">
        <Text className="text-text-tertiary">Unknown category</Text>
        <LinkPressable href="/explore" className="p-4">
          <Text className="text-brand-400">Explore categories</Text>
        </LinkPressable>
      </View>
    );
  }

  return (
    <View className="flex-1 bg-dark-bg">
      <PageTitle title={facet.title} />
      {/* Header (band is full-bleed; inner content tracks the page column) */}
      <View
        className="border-b border-dark-border"
        style={{ paddingTop: insets.top + 8 }}
      >
        <View className="px-6 pb-2" style={pageStyle}>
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
              <PageHeading>{facet.title}</PageHeading>
              <View className="flex-row items-center gap-1.5">
                <Ionicons
                  name={group.icon}
                  size={11}
                  color={group.accent}
                  accessible={false}
                  accessibilityElementsHidden
                  aria-hidden={true}
                  importantForAccessibility="no"
                />
                <Text
                  className="text-xs font-semibold"
                  style={{ color: group.accent }}
                >
                  {FACET_GROUPS[facet.group]?.title ?? "Category"}
                </Text>
              </View>
            </View>
            <LinkPressable
              href={{ pathname: "/explore", params: { group: facet.group } }}
              accessibilityLabel="Browse all categories"
              className="h-11 w-11 items-center justify-center active:opacity-70"
            >
              <Ionicons name="grid-outline" size={21} color={group.accent} />
            </LinkPressable>
          </View>
        </View>
        {choices.length > 1 && (
          <View style={pageStyle}>
            <DiscoveryFilters
              label="Narrow these picks"
              choices={choices}
              selected={selected}
              onChange={(key) => setFilter({ category: facetKey, key })}
              accent={group.accent}
            />
          </View>
        )}
      </View>

      {/* Featured + grid */}
      {isLoading ? (
        <GridSkeleton />
      ) : (
        <View className="flex-1 px-6 pt-5" style={pageStyle}>
          <FlashList
            key={`grid-${numColumns}-${facetKey}-${selected}`}
            {...(Platform.OS === "web" ? { windowSize: 3, initialNumToRender: 4, maxToRenderPerBatch: 4 } : {})}
            data={rest}
            renderItem={renderItem}
            numColumns={numColumns}
            estimatedItemSize={itemWidth * 1.5 + 48}
            contentContainerStyle={{ paddingBottom: insets.bottom + 40 }}
            keyExtractor={(item: FacetItem) => item._id}
            ListHeaderComponent={listHeader}
            ListEmptyComponent={
              hero ? null : facetShowsQuery.isError ? (
                <View className="items-center py-12">
                  <Text className="text-text-secondary">Couldn’t load these shows.</Text>
                  <Pressable accessibilityRole="button" onPress={() => facetShowsQuery.refetch()} className="p-4">
                    <Text className="font-bold text-brand-400">Try again</Text>
                  </Pressable>
                </View>
              ) : (
                <View className="flex-1 items-center justify-center px-4 py-20">
                  <Ionicons name="sparkles" size={28} color="#6B7280" />
                  <Text className="mt-4 text-center text-[16px] font-bold text-text-primary">
                    Nothing here yet
                  </Text>
                  <Text className="mt-2 text-center text-[13px] leading-5 text-text-tertiary">
                    This category fills in as the catalog is indexed.
                  </Text>
                </View>
              )
            }
          />
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  heroBadge: {
    alignItems: "center",
    alignSelf: "flex-start",
    borderRadius: 999,
    flexDirection: "row",
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 3,
  },
  heroCard: {
    backgroundColor: "#161A22",
    borderColor: "rgba(255,255,255,0.08)",
    borderRadius: 20,
    borderWidth: StyleSheet.hairlineWidth,
    minHeight: 214,
    overflow: "hidden",
  },
  wideHero: { minHeight: 300 },
  heroContent: {
    flex: 1,
    justifyContent: "flex-end",
    padding: 16,
  },
});
