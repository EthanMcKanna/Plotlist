import { Image } from "expo-image";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";

import type { AccentTheme } from "../lib/appearance";
import { useAccent } from "../lib/appearanceStore";
import { tasteMatchTier } from "../lib/plotlist/recsRanking";

type SharedFavoriteShow = {
  _id?: string;
  showId?: string;
  title: string;
  posterUrl?: string | null;
};

type SharedFacet = {
  key: string;
  title: string;
  score: number;
};

// The percent is calibrated against random watcher pairs (50 = an average
// pair — see TASTE_MATCH_CALIBRATION), so the meter anchors it with an "avg"
// tick instead of pretending 0–100 is a linear scale.
function tierAccent(percent: number, accentTheme: AccentTheme) {
  if (percent >= 70) return "#22C55E";
  if (percent >= 40) return accentTheme.ramp[400];
  return "#F59E0B";
}

export function TasteMatchMeter({
  percent,
  height = 6,
  showAverageTick = true,
}: {
  percent: number;
  height?: number;
  showAverageTick?: boolean;
}) {
  const accentTheme = useAccent();
  const accent = tierAccent(percent, accentTheme);
  return (
    <View
      accessibilityRole="progressbar"
      accessibilityValue={{ min: 0, max: 100, now: percent }}
      style={[styles.meterTrack, { height, borderRadius: height / 2 }]}
    >
      <View
        style={[
          styles.meterFill,
          {
            width: `${Math.max(3, Math.min(100, percent))}%`,
            backgroundColor: accent,
            borderRadius: height / 2,
          },
        ]}
      />
      {showAverageTick ? <View style={[styles.meterTick, { height: height + 6 }]} /> : null}
    </View>
  );
}

// Small pill for list rows (people discovery).
export function TasteMatchChip({ percent }: { percent: number }) {
  const accentTheme = useAccent();
  const accent = tierAccent(percent, accentTheme);
  return (
    <View
      style={[styles.chip, { borderColor: `${accent}55`, backgroundColor: `${accent}1F` }]}
      accessibilityLabel={`${percent} percent taste match`}
    >
      <Ionicons name="sparkles" size={10} color={accent} />
      <Text style={{ color: accent }} className="text-[11px] font-bold">
        {percent}%
      </Text>
    </View>
  );
}

export function TasteMatchSummarySkeleton() {
  return (
    <View className="border-y border-dark-border/70 py-4">
      <View className="h-3 w-24 rounded bg-dark-elevated" />
      <View className="mt-2.5 flex-row items-center gap-3">
        <View className="h-7 w-16 rounded bg-dark-elevated" />
        <View className="h-1.5 flex-1 rounded-full bg-dark-elevated" />
      </View>
      <View className="mt-2.5 flex-row gap-1.5">
        <View className="h-6 w-24 rounded-full bg-dark-elevated" />
        <View className="h-6 w-20 rounded-full bg-dark-elevated" />
      </View>
    </View>
  );
}

export function TasteMatchSummary({
  percent,
  sharedFavoriteShows,
  sharedFacets = [],
  hasPicks = false,
  onPress,
  variant = "card",
}: {
  percent: number;
  sharedFavoriteShows: SharedFavoriteShow[];
  sharedFacets?: SharedFacet[];
  hasPicks?: boolean;
  onPress?: () => void;
  variant?: "compact" | "card";
}) {
  const accentTheme = useAccent();
  const tier = tasteMatchTier(percent);
  const accent = tierAccent(percent, accentTheme);

  if (variant === "compact") {
    return <TasteMatchChip percent={percent} />;
  }

  const visibleFacets = sharedFacets.slice(0, 3);
  const extraFacets = sharedFacets.length - visibleFacets.length;
  const sharedCount = sharedFavoriteShows.length;
  const covers = sharedFavoriteShows.filter((show) => show.posterUrl).slice(0, 3);
  const body = (
    <View className="gap-2 border-y border-dark-border/70 py-4">
      <View className="flex-row items-center gap-3">
        <View className="flex-1">
          <Text className="text-[15px] font-semibold text-text-secondary">Taste match</Text>
          <View className="flex-row flex-wrap items-baseline gap-x-2">
            <Text className="text-[30px] font-extrabold leading-[36px] tracking-tight text-text-primary">
              {percent}%
            </Text>
            <Text className="text-sm font-semibold" style={{ color: accent }}>
              {tier.label}
            </Text>
          </View>
        </View>
        {covers.map((show, i) => (
          <Image
            key={show._id ?? show.showId ?? i}
            source={{ uri: show.posterUrl! }}
            style={{
              width: 38,
              height: 57,
              borderRadius: 6,
              marginLeft: i ? -22 : 0,
              borderWidth: 1,
              borderColor: "#161A22",
            }}
            contentFit="cover"
          />
        ))}
      </View>
      <TasteMatchMeter percent={percent} />
      {!!visibleFacets.length && (
        <View className="flex-row flex-wrap gap-x-3 gap-y-1">
          {visibleFacets.map((facet) => (
            <Text key={facet.key} className="text-sm font-medium text-text-secondary">
              {facet.title}
            </Text>
          ))}
          {extraFacets > 0 && <Text className="text-sm text-text-secondary">+{extraFacets}</Text>}
        </View>
      )}
      {(sharedCount > 0 || onPress) && (
        <View className="flex-row flex-wrap items-center justify-between gap-2">
          {sharedCount > 0 && (
            <Text className="text-sm text-text-secondary">
              {sharedCount} show{sharedCount === 1 ? "" : "s"} in common
            </Text>
          )}
          {onPress && (
            <View className="flex-row items-center gap-1">
              <Text className="text-[15px] font-semibold text-brand-300">
                {hasPicks ? "Picks for you" : "Breakdown"}
              </Text>
              <Ionicons name="chevron-forward" size={15} color={accentTheme.ramp[300]} />
            </View>
          )}
        </View>
      )}
    </View>
  );

  if (!onPress) return body;
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={`Taste match ${percent} percent — see full breakdown`}
      className="active:opacity-85"
    >
      {body}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  chip: {
    alignItems: "center",
    borderRadius: 999,
    borderWidth: StyleSheet.hairlineWidth,
    flexDirection: "row",
    gap: 3,
    paddingHorizontal: 8,
    paddingVertical: 3,
  },
  meterFill: {
    height: "100%",
  },
  meterTick: {
    backgroundColor: "rgba(241,243,247,0.45)",
    left: "50%",
    position: "absolute",
    top: -3,
    width: 2,
  },
  meterTrack: {
    backgroundColor: "rgba(255,255,255,0.08)",
    overflow: "visible",
    position: "relative",
    width: "100%",
  },
});
