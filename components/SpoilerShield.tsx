import { useState, type ReactNode } from "react";
import { Pressable, Text } from "react-native";
import * as Haptics from "expo-haptics";
import { Ionicons } from "@expo/vector-icons";

// Keep hidden text out of the accessibility tree and DOM until revealed.
export function SpoilerShield({ active, children }: { active: boolean; children: ReactNode }) {
  const [revealed, setRevealed] = useState(false);
  if (!active || revealed) return <>{children}</>;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel="Reveal spoilers"
      className="min-h-[52px] flex-row items-center gap-2 border-y border-dark-border active:opacity-60"
      onPress={() => {
        void Haptics.selectionAsync();
        setRevealed(true);
      }}
    >
      <Ionicons name="eye-off-outline" size={18} color="#9BA1B0" />
      <Text className="text-[15px] font-semibold text-text-secondary">Reveal spoilers</Text>
    </Pressable>
  );
}
