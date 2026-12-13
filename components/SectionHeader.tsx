import type { ReactNode } from "react";
import { Text, View } from "react-native";

export function SectionHeader({
  title,
  action,
  uppercase = false,
}: {
  title: string;
  action?: ReactNode;
  uppercase?: boolean;
}) {
  return (
    <View className="flex-row items-center justify-between">
      <Text
        accessibilityRole="header"
        className={`shrink font-bold ${uppercase ? "uppercase tracking-widest text-xs text-text-secondary" : "text-xl tracking-tight text-text-primary"}`}
      >
        {title}
      </Text>
      {action ? action : null}
    </View>
  );
}
