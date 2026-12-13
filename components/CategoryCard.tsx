import { memo } from "react";
import { StyleSheet, Text, View } from "react-native";
import { Image } from "expo-image";
import { LinearGradient } from "expo-linear-gradient";
import { Ionicons } from "@expo/vector-icons";
import * as Haptics from "expo-haptics";

import { LinkPressable } from "./LinkPressable";
import { formatShowCount, getGenreExplorerGroup, withAlpha } from "../lib/genreExplorer";
import { useFacetPosters } from "../lib/useFacetPosters";
import { resizeTmdbImageUrl } from "../lib/tmdbImages";
import type { FacetDef } from "../lib/plotlist/facets";
import { useAccent } from "../lib/appearanceStore";

export const CATEGORY_WIDTH = 176;
export const CATEGORY_HEIGHT = 152;

export const CategoryCard = memo(function CategoryCard({ facet, count, width = CATEGORY_WIDTH }: {
  facet: FacetDef;
  count?: number;
  width?: number;
}) {
  useAccent();
  const { accent, icon } = getGenreExplorerGroup(facet.group);
  const posters = useFacetPosters(facet.key);
  const countLabel = formatShowCount(count ?? 0);
  const hint = countLabel ? `${countLabel} shows` : null;
  return (
    <LinkPressable
      href={`/facet/${facet.key}`}
      accessibilityLabel={`Browse ${facet.title}${hint ? ", " + hint : ""}`}
      accessibilityRole="button"
      onPress={() => void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light)}
      style={[styles.frame, { width }]}
      className="active:opacity-80 hover:opacity-90 web:transition-opacity"
    >
      <View style={styles.images} accessible={false}>
        {posters.length ? posters.slice(0, 3).map((uri, index) => (
          <Image
            key={index}
            source={{ uri: resizeTmdbImageUrl(uri, "w185") }}
            recyclingKey={uri}
            style={styles.image}
            contentFit="cover"
            cachePolicy="memory-disk"
            priority="low"
            transition={140}
          />
        )) : <Ionicons name={icon} size={32} color={accent} accessible={false} />}
      </View>
      <LinearGradient
        style={StyleSheet.absoluteFill}
        colors={["transparent", "rgba(16,19,27,0.16)", "#10131B", "#10131B"]}
        locations={[0, 0.34, 0.71, 1]}
      />
      <LinearGradient
        style={StyleSheet.absoluteFill}
        colors={["transparent", withAlpha(accent, 0.12)]}
      />
      <Text numberOfLines={3} className="text-[15px] font-extrabold leading-[18px] text-text-primary">
        {facet.title}
      </Text>
      {hint && <Text style={[styles.count, { color: accent }]}>{hint}</Text>}
    </LinkPressable>
  );
});

const styles = StyleSheet.create({
  frame: {
    minHeight: CATEGORY_HEIGHT, paddingHorizontal: 12, paddingBottom: 12, paddingTop: 72,
    justifyContent: "flex-end", backgroundColor: "#1C2028", borderRadius: 16, overflow: "hidden",
  },
  images: {
    position: "absolute", top: 0, left: 0, right: 0, height: "74%", flexDirection: "row",
    gap: 2, alignItems: "center", justifyContent: "center",
  },
  image: { flex: 1, height: "100%" },
  count: { marginTop: 4, fontSize: 12, fontWeight: "600" },
});
