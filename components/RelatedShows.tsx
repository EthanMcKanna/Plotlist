import { memo, useMemo, useState } from "react";
import { Pressable, Text, View } from "react-native";
import { useAccent } from "../lib/appearanceStore";
import { useContentWidth } from "../lib/webLayout";
import { discoveryChoices } from "../lib/plotlist/discoveryFacets";
import type { RelatedShow } from "../lib/relatedShows";
import { DiscoveryFilters } from "./DiscoveryFilters";
import { FlashList } from "./FlashList";
import { RailArrowsBox } from "./HorizontalRail";
import { ShimmerBlock } from "./ShowDetailSkeleton";
import { SimilarShowCard } from "./SimilarShowCard";

export const RelatedShows = memo(function RelatedShows({ items, loading, retry }: {
  items: RelatedShow[];
  loading: boolean;
  retry?: () => void;
}) {
  const accent = useAccent();
  const width = Math.min(312, useContentWidth() - 68);
  const [filter, setFilter] = useState("");
  const choices = useMemo(() => [
    { key: "", title: "All", count: items.length },
    ...discoveryChoices(items, 2, 4),
  ], [items]);
  const selected = choices.some(({ key }) => key === filter) ? filter : "";
  const columns = useMemo(() => {
    const rows = selected ? items.filter(({ facetKeys }) => facetKeys.includes(selected)) : items;
    const pairs: RelatedShow[][] = [];
    for (let i = 0; i < rows.length; i += 2) pairs.push(rows.slice(i, i + 2));
    return pairs;
  }, [items, selected]);
  if (!items.length && !loading && !retry) return null;
  return (
    <View className="mt-8">
      <Text accessibilityRole="header" className="px-6 text-xl font-bold tracking-tight text-text-primary">
        More like this
      </Text>
      <DiscoveryFilters
        label="What you liked about this show"
        choices={choices}
        selected={selected}
        onChange={setFilter}
        accent={accent.ramp[400]}
      />
      {loading && !items.length ? (
        <View className="gap-3 px-6 pt-3">
          {[0, 1].map((i) => <ShimmerBlock key={i} width={width} height={102} radius={12} />)}
        </View>
      ) : !items.length ? (
        <Pressable accessibilityRole="button" onPress={retry} className="self-start px-6 py-4">
          <Text className="font-semibold text-brand-400">Retry related shows</Text>
        </Pressable>
      ) : (
        <RailArrowsBox>
          <FlashList
            key={selected}
            horizontal
            data={columns}
            estimatedItemSize={width + 20}
            keyExtractor={(pair: RelatedShow[]) => pair[0].key}
            renderItem={({ item: pair }: { item: RelatedShow[] }) => (
              <View style={{ width, marginRight: 20 }}>
                {pair.map((item) => <SimilarShowCard key={item.key} item={item} selected={selected} />)}
              </View>
            )}
            snapToInterval={width + 20}
            decelerationRate="fast"
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={{ paddingLeft: 24, paddingRight: 4, paddingTop: 8 }}
          />
        </RailArrowsBox>
      )}
    </View>
  );
});
