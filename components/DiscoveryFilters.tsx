import { Platform, Pressable, StyleSheet, Text, View } from "react-native";
import * as Haptics from "expo-haptics";
import { HorizontalRail } from "./HorizontalRail";
import type { DiscoveryChoice } from "../lib/plotlist/discoveryFacets";

// The selection stays in the parent so the result list can reset its
// scroll position without losing the user's place in the filter row.
export function DiscoveryFilters({ choices, selected, onChange, label, accent, inset = 24, resetOnReselect = true }: {
  choices: DiscoveryChoice[];
  selected: string;
  onChange: (key: string) => void;
  label: string;
  accent: string;
  inset?: number;
  resetOnReselect?: boolean;
}) {
  if (choices.length < 2) return null;
  return (
    <HorizontalRail accessibilityLabel={label} contentContainerStyle={{ paddingHorizontal: inset, gap: 18 }}>
      {choices.map(({ key, title, count }) => {
        const active = selected === key;
        return (
          <Pressable
            key={key}
            accessibilityRole="button"
            accessibilityLabel={count == null ? title : `${title}, ${count} shows`}
            accessibilityState={{ selected: active }}
            aria-pressed={Platform.OS === "web" ? active : undefined}
            style={styles.tab}
            className="active:opacity-70 hover:opacity-80"
            onPress={() => {
              if (active && (!resetOnReselect || choices[0].key === key)) return;
              void Haptics.selectionAsync();
              onChange(active ? choices[0].key : key);
            }}
          >
            <Text style={[styles.title, active && styles.active]}>{title}</Text>
            {count != null && <Text style={[styles.count, active && { color: accent }]}>{count}</Text>}
            {active && <View style={[styles.line, { backgroundColor: accent }]} />}
          </Pressable>
        );
      })}
    </HorizontalRail>
  );
}

const styles = StyleSheet.create({
  tab: { alignItems: "center", flexDirection: "row", gap: 5, minHeight: 44, paddingVertical: 8 },
  title: { color: "#9BA1B0", fontSize: 14, fontWeight: "600" },
  active: { color: "#F1F3F7" },
  count: { fontVariant: ["tabular-nums"], fontSize: 12, fontWeight: "600", color: "#8993A6" },
  line: { position: "absolute", left: 0, right: 0, bottom: 0, height: 2, borderRadius: 1 },
});
