import { useEffect } from "react";
import { StyleSheet, View } from "react-native";
import Animated, {
  Easing,
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withTiming,
} from "react-native-reanimated";
import { Ionicons } from "@expo/vector-icons";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { GlassPressable } from "./NativeGlass";
import { SHOW_BACK_BUTTON, useIsWideLayout, useWebPageStyle } from "../lib/webLayout";

// Shared with app/show/[id].tsx so the skeleton and the real hero can never
// drift apart: same backdrop height, same floating poster geometry, same
// desktop-web content column.
export const SHOW_BACKDROP_HEIGHT = 294;
export const SHOW_POSTER_WIDTH = 104;
export const SHOW_POSTER_HEIGHT = 156;
export const SHOW_DETAIL_MAX_WIDTH = 1040;

function useShimmer() {
  const value = useSharedValue(0);
  useEffect(() => {
    value.value = 0;
    value.value = withRepeat(
      withTiming(1, { duration: 1100, easing: Easing.inOut(Easing.quad) }),
      -1,
      true,
    );
  }, [value]);
  return value;
}

export function ShimmerBlock({
  width,
  height,
  radius = 12,
  style,
}: {
  width: number | `${number}%`;
  height: number;
  radius?: number;
  style?: object;
}) {
  const shimmer = useShimmer();
  const animatedStyle = useAnimatedStyle(() => ({
    opacity: 0.5 + shimmer.value * 0.3,
  }));
  return (
    <Animated.View
      style={[styles.block, { width, height, borderRadius: radius }, animatedStyle, style]}
    />
  );
}

// Instant placeholder for the show detail surface so navigation never falls
// back to the app-icon boot screen while queries resolve. Mirrors the real
// layout with poster and title sharing the bottom of the backdrop.
export function ShowDetailSkeleton({ onBack }: { onBack?: () => void }) {
  const insets = useSafeAreaInsets();
  const wide = useIsWideLayout();
  // Same centered column the loaded page scrolls in, so the skeleton doesn't
  // snap sideways when the real content arrives on desktop web / wide iPad.
  const webPageStyle = useWebPageStyle(SHOW_DETAIL_MAX_WIDTH);

  return (
    <View style={styles.root}>
      <View style={[styles.column, webPageStyle]}>
        <ShimmerBlock width="100%" height={SHOW_BACKDROP_HEIGHT} radius={0} />
        <View style={styles.posterWrap}>
          <ShimmerBlock
            width={SHOW_POSTER_WIDTH}
            height={SHOW_POSTER_HEIGHT}
            radius={12}
            style={styles.poster}
          />
          <View style={styles.titleBlock}>
            <ShimmerBlock width="86%" height={26} radius={8} />
            <ShimmerBlock width="72%" height={14} radius={7} style={{ marginTop: 10 }} />
            <ShimmerBlock width="65%" height={32} radius={999} style={{ marginTop: 16 }} />
          </View>
        </View>
        <View style={[styles.body, { marginTop: 24, gap: 10, flexDirection: wide ? "row" : "column" }]}>
          <ShimmerBlock width={wide ? "36%" : "100%"} height={52} radius={16} />
          <View style={[styles.actionRow, wide && styles.actionSelector]}>
            {[0, 1, 2].map((key) => (
              <View key={key} style={styles.actionSelector}>
                <ShimmerBlock width="100%" height={wide ? 52 : 46} radius={13} />
              </View>
            ))}
          </View>
        </View>

        {/* Description lines */}
        <View style={styles.body}>
          <ShimmerBlock width="100%" height={14} radius={7} style={{ marginTop: 24 }} />
          <ShimmerBlock width="96%" height={14} radius={7} style={{ marginTop: 8 }} />
          <ShimmerBlock width="84%" height={14} radius={7} style={{ marginTop: 8 }} />
        </View>
      </View>

      {onBack && SHOW_BACK_BUTTON ? (
        <GlassPressable
          onPress={onBack}
          radius={999}
          variant="control"
          accessibilityLabel="Go back"
          style={[styles.back, { top: insets.top + 8 }]}
          contentStyle={styles.backContent}
        >
          <Ionicons name="chevron-back" size={22} color="#f4f6fb" />
        </GlassPressable>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    backgroundColor: "#0D0F14",
    flex: 1,
  },
  block: {
    backgroundColor: "rgba(255,255,255,0.08)",
  },
  column: {
    flex: 1,
  },
  posterWrap: {
    alignItems: "center",
    flexDirection: "row",
    gap: 16,
    marginTop: -SHOW_POSTER_HEIGHT / 2,
    paddingHorizontal: 24,
  },
  poster: {
    backgroundColor: "rgba(255,255,255,0.10)",
  },
  titleBlock: {
    flex: 1,
  },
  actionRow: {
    flexDirection: "row",
    gap: 8,
  },
  actionSelector: {
    flex: 1,
  },
  body: {
    paddingHorizontal: 24,
  },
  back: {
    left: 20,
    position: "absolute",
  },
  backContent: {
    alignItems: "center",
    height: 40,
    justifyContent: "center",
    width: 40,
  },
});
