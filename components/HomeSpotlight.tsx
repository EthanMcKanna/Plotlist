import { memo, useCallback, useRef, useState } from "react";
import {
  FlatList, Platform, Pressable, StyleSheet, Text, View, useWindowDimensions,
  type ViewToken,
} from "react-native";
import { Image } from "expo-image";
import { LinearGradient } from "expo-linear-gradient";
import { Ionicons } from "@expo/vector-icons";
import type { Href } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useAccent } from "../lib/appearanceStore";
import { useContentWidth, useIsDesktopWeb, WEB_PAGE_MAX_WIDTH } from "../lib/webLayout";
import { resizeTmdbImageUrl } from "../lib/tmdbImages";
import { HomeArtworkFallback } from "./HomeArtworkFallback";
import { LinkPressable } from "./LinkPressable";
import { ShimmerBlock } from "./ShowDetailSkeleton";

export type Spotlight = {
  key: string;
  image?: string | null;
  title: string;
  context: string;
  detail: string;
  label: string;
  href?: Href;
  onPress?: () => void;
  mark?: { label: string; onPress: () => void };
};

export const SPOTLIGHT_LIMIT = 6;
const navigationRole = Platform.OS === "web" ? "link" : "button";
const viewability = { itemVisiblePercentThreshold: 51 };
const keyFor = (slide: Spotlight) => slide.key;
const shade = ["rgba(7,9,13,0.68)", "rgba(7,9,13,0.04)", "rgba(13,15,20,0.06)", "rgba(13,15,20,0.75)", "#0D0F14"] as const;
const stops = [0, 0.29, 0.46, 0.77, 1] as const;

function useStageSize() {
  const desktop = useIsDesktopWeb();
  const top = useSafeAreaInsets().top;
  const { fontScale, height: viewport } = useWindowDimensions();
  const width = Math.min(useContentWidth(), WEB_PAGE_MAX_WIDTH);
  const base = Math.max(310, Math.min(width * 1.02, viewport * 0.5, 455));
  const height = Math.round(base + Math.max(0, fontScale - 1) * 132 + (desktop ? 0 : top));
  return { width, height, desktop, fontScale };
}

export function SpotlightSkeleton() {
  const { width, height } = useStageSize();
  return <ShimmerBlock width={width} height={height} radius={0} />;
}

const Slide = memo(function Slide({ item, width, height, first }: {
  item: Spotlight; width: number; height: number; first: boolean;
}) {
  const accent = useAccent();
  const [failed, setFailed] = useState<string>();
  const art = resizeTmdbImageUrl(item.image, width >= 600 ? "w1280" : "w780");
  const content = (
    <>
      {art && art !== failed ? (
        <Image style={StyleSheet.absoluteFill} source={{ uri: art }} recyclingKey={art}
          contentFit="cover" cachePolicy="memory-disk" priority={first ? "high" : "normal"}
          onError={() => setFailed(art)} accessible={false} />
      ) : <HomeArtworkFallback title={item.title} subtitle={null} accent={accent.ramp[500]} copyVisible={false} markVisible={false} ornamentsVisible={false} compact />}
      <LinearGradient colors={shade} locations={stops} style={StyleSheet.absoluteFill} />
      <View style={[styles.copy, item.mark && styles.roomForMark]}>
        <Text numberOfLines={2} style={styles.context}>{item.context}</Text>
        <Text numberOfLines={2} style={[styles.title, width > 640 && styles.wideTitle]}>{item.title}</Text>
        {!!item.detail && <Text numberOfLines={2} style={styles.detail}>{item.detail}</Text>}
      </View>
    </>
  );
  const props = { accessibilityLabel: item.label, onPress: item.onPress, style: styles.slide };
  return (
    <View style={{ width, height }}>
      {item.href ? (
        <LinkPressable {...props} accessibilityRole={navigationRole} href={item.href} className="active:opacity-90">{content}</LinkPressable>
      ) : (
        <Pressable {...props} accessibilityRole="button" className="active:opacity-90">{content}</Pressable>
      )}
      {item.mark && (
        <Pressable accessibilityRole="button" accessibilityLabel={item.mark.label} onPress={item.mark.onPress}
          className="active:opacity-75 hover:opacity-80" style={styles.mark}>
          <Ionicons name="checkmark" size={26} color="#0D0F14" accessible={false} />
        </Pressable>
      )}
    </View>
  );
});

// Swiping is always manual. No autoplay timer and no per-frame JS scroll listener.
export function HomeSpotlight({ slides, resume = false }: { slides: Spotlight[]; resume?: boolean }) {
  const { width, height, desktop, fontScale } = useStageSize();
  const pager = useRef<FlatList<Spotlight>>(null);
  const [page, setPage] = useState(0);
  const current = Math.min(page, slides.length - 1);
  const onViewableItemsChanged = useCallback(({ viewableItems }: { viewableItems: ViewToken[] }) => {
    const index = viewableItems[0]?.index;
    if (index != null) setPage(index);
  }, []);
  const renderSlide = useCallback(({ item, index }: { item: Spotlight; index: number }) =>
    <Slide item={item} width={width} height={height} first={index === 0} />, [height, width]);
  if (!slides.length || width <= 0) return null;
  return (
    <View style={{ height }} key={`${width}:${fontScale}`}>
      <FlatList
        ref={pager}
        data={slides}
        horizontal
        pagingEnabled
        showsHorizontalScrollIndicator={false}
        initialScrollIndex={current}
        initialNumToRender={2}
        maxToRenderPerBatch={2}
        windowSize={3}
        keyExtractor={keyFor}
        renderItem={renderSlide}
        getItemLayout={(_, index) => ({ length: width, offset: index * width, index })}
        viewabilityConfig={viewability}
        onViewableItemsChanged={onViewableItemsChanged}
        accessibilityLabel={resume ? "Continue watching rail" : "Trending shows"}
      />
      <View pointerEvents="box-none" style={styles.footer}>
        <View style={styles.dots} pointerEvents="none" accessibilityElementsHidden aria-hidden>
          {slides.length > 1 && slides.map((slide, i) =>
            <View key={slide.key} style={[styles.dot, i === current && styles.selected]} />)}
        </View>
        {desktop && slides.length > 1 && ([-1, 1] as const).map(step => (
          <Pressable key={step} disabled={current + step < 0 || current + step >= slides.length}
            onPress={() => pager.current?.scrollToIndex({ index: current + step })}
            accessibilityLabel={step < 0 ? "Previous show" : "Next show"} accessibilityRole="button"
            style={styles.arrow} className="disabled:opacity-25 hover:opacity-75">
            <Ionicons name={step < 0 ? "chevron-back" : "chevron-forward"} size={19} color="white" />
          </Pressable>
        ))}
        {resume && (
          <LinkPressable accessibilityRole={navigationRole} href="/continue" accessibilityLabel="All shows" style={styles.more} className="active:opacity-60">
            <Text style={styles.moreText}>All shows</Text>
            <Ionicons name="chevron-forward" color="#C8CED9" size={14} />
          </LinkPressable>
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  slide: { flex: 1, justifyContent: "flex-end", paddingHorizontal: 24, paddingBottom: 48 },
  copy: { maxWidth: 640 },
  roomForMark: { marginRight: 58 },
  context: { fontWeight: "700", fontSize: 12, letterSpacing: 1.2, textTransform: "uppercase", color: "#E3E7EF" },
  title: { fontWeight: "800", fontSize: 34, letterSpacing: -1.15, color: "white", marginVertical: 4 },
  wideTitle: { fontSize: 46, letterSpacing: -1.4 },
  detail: { fontSize: 15, fontWeight: "500", color: "#DEE2EB" },
  mark: { position: "absolute", bottom: 51, right: 24, width: 48, height: 48, backgroundColor: "#F8FAFF",
    borderRadius: 24, alignItems: "center", justifyContent: "center" },
  footer: { flexDirection: "row", alignItems: "center", position: "absolute", bottom: 0, left: 24, right: 24 },
  dots: { flex: 1, flexDirection: "row", gap: 6, alignItems: "center", height: 44 },
  dot: { width: 5, height: 5, borderRadius: 3, backgroundColor: "#636975" },
  selected: { width: 18, backgroundColor: "#F1F3F7" },
  arrow: { width: 44, height: 44, alignItems: "center", justifyContent: "center" },
  more: { minHeight: 44, gap: 3, flexDirection: "row", alignItems: "center", paddingLeft: 10 },
  moreText: { color: "#C8CED9", fontSize: 14, fontWeight: "600" },
});
