import { memo, useMemo } from "react";
import { FlatList, StyleSheet, Text, View } from "react-native";
import { Image } from "expo-image";
import { Ionicons } from "@expo/vector-icons";
import * as Haptics from "expo-haptics";

import { LinkPressable } from "./LinkPressable";
import { RailArrowsBox } from "./HorizontalRail";
import { formatShowCount, getGenreExplorerGroup } from "../lib/genreExplorer";
import { useFacetPosters } from "../lib/useFacetPosters";
import { resizeTmdbImageUrl } from "../lib/tmdbImages";
import { useContentWidth } from "../lib/webLayout";
import type { FacetDef } from "../lib/plotlist/facets";

export const CategoryRow = memo(function CategoryRow({ facet, count, width }: {
  facet: FacetDef; count?: number; width: number;
}) {
  const { accent, icon } = getGenreExplorerGroup(facet.group);
  const posters = useFacetPosters(facet.key);
  const total = formatShowCount(count ?? 0);
  const hint = total ? total + (count === 1 ? " show" : " shows") : null;
  return (
    <LinkPressable
      accessibilityRole="link"
      href={`/facet/${facet.key}`}
      accessibilityLabel={`Browse ${facet.title}${hint ? ", " + hint : ""}`}
      onPress={() => void Haptics.selectionAsync()}
      style={[styles.row, { width }]}
      className="active:opacity-60 hover:opacity-75"
    >
      <View style={styles.art} accessible={false}>
        {posters.length ? posters.slice(0, 3).map((uri, i) => (
          <Image
            key={i}
            source={{ uri: resizeTmdbImageUrl(uri, "w154") }}
            recyclingKey={uri}
            style={[styles.cover, { left: i * 20, top: i * 3, width: 44 - i * 4, height: 66 - i * 6, zIndex: 3 - i }]}
            cachePolicy="memory-disk" priority="low" transition={120} accessible={false}
          />
        )) : <Ionicons name={icon} size={27} color={accent} accessible={false} />}
      </View>
      <View className="min-w-0 flex-1">
        <Text className="text-[16px] font-semibold leading-5 tracking-tight text-text-primary">{facet.title}</Text>
        {hint && <Text className="mt-1 text-[13px] text-text-tertiary">{hint}</Text>}
      </View>
      <Ionicons name="chevron-forward" size={16} color="#8993A6" accessible={false} />
    </LinkPressable>
  );
});

export function CategoryRail({ facets, label }: { facets: FacetDef[]; label: string }) {
  const width = Math.min(308, useContentWidth() - (facets.length > 2 ? 80 : 48));
  const columns = useMemo(() => {
    const pairs: FacetDef[][] = [];
    for (let i = 0; i < facets.length; i += 2) pairs.push(facets.slice(i, i + 2));
    return pairs;
  }, [facets]);
  return (
    <RailArrowsBox>
      <FlatList
        horizontal
        data={columns}
        renderItem={({ item }) => (
          <View style={{ width, marginRight: 24 }}>
            {item.map((facet) => <CategoryRow key={facet.key} facet={facet} width={width} />)}
          </View>
        )}
        keyExtractor={(pair) => pair[0].key}
        showsHorizontalScrollIndicator={false}
        snapToInterval={width + 24}
        decelerationRate="fast"
        contentContainerStyle={{ paddingLeft: 24 }}
        getItemLayout={(_, index) => ({ index, length: width + 24, offset: index * (width + 24) })}
        initialNumToRender={2}
        maxToRenderPerBatch={2}
        windowSize={3}
        accessibilityLabel={label}
      />
    </RailArrowsBox>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: "row", gap: 14, alignItems: "center", paddingVertical: 9 },
  art: { width: 76, height: 66, alignItems: "center", justifyContent: "center" },
  cover: { position: "absolute", borderColor: "#0D0F14", borderWidth: 1, borderRadius: 6, backgroundColor: "#1C2028" },
});
