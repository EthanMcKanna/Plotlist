import { useEffect } from "react";
import { StyleSheet, useWindowDimensions, View } from "react-native";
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

// Share the photo height with the loaded view, including the safe area.
export function useShowArtworkHeight() {
  const inset = useSafeAreaInsets().top;
  const wide = useIsWideLayout();
  const { height, width } = useWindowDimensions();
  return Math.round(Math.max(236, Math.min(width * 0.82, height * 0.44, wide ? 470 : 360)) + inset * 0.55);
}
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
// centered title and action layout at the foot of the artwork.
export function ShowDetailSkeleton({ onBack }: { onBack?: () => void }) {
  const insets = useSafeAreaInsets();
  const artworkHeight = useShowArtworkHeight();
  // Same centered column the loaded page scrolls in, so the skeleton doesn't
  // snap sideways when the real content arrives on desktop web / wide iPad.
  const webPageStyle = useWebPageStyle(SHOW_DETAIL_MAX_WIDTH);

  return (
    <View style={styles.root}>
      <View style={[styles.column, webPageStyle]}>
        <ShimmerBlock width="100%" height={artworkHeight} radius={0} />
        <View style={{ marginTop: -70, alignItems: "center", paddingHorizontal: 24, gap: 10 }}>
          <ShimmerBlock width="68%" height={38} radius={8} />
          <ShimmerBlock width="60%" height={17} radius={6} />
          <ShimmerBlock width="52%" height={15} radius={6} />
          <ShimmerBlock width="100%" height={48} radius={24} style={{ maxWidth: 440, marginTop: 10 }} />
          <View style={{ flexDirection: "row", width: "100%", maxWidth: 440, justifyContent: "space-around", paddingVertical: 10 }}>
            {[0, 1, 2].map(key => <ShimmerBlock key={key} width={32} height={32} radius={8} />)}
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
