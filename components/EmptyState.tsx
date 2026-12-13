import type { ComponentProps } from "react";
import { Text, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import type { Href } from "expo-router";

import { useAccent } from "../lib/appearanceStore";
import { GlassSurface } from "./NativeGlass";
import { LinkPressable } from "./LinkPressable";

type EmptyStateProps = {
  title: string;
  description?: string;
  icon?: ComponentProps<typeof Ionicons>["name"];
  action?: { href: Href; label: string };
};

export function EmptyState({ title, description, icon, action }: EmptyStateProps) {
  const accent = useAccent();
  return (
    <GlassSurface radius={18} variant="surface" fallbackColor="rgba(22,26,34,0.72)">
      <View className="items-center justify-center px-5 py-7">
        {icon ? (
          <View className="mb-3 h-12 w-12 items-center justify-center rounded-full bg-brand-500/10">
            <Ionicons name={icon} size={24} color={accent.ramp[400]} accessible={false} />
          </View>
        ) : null}
        <Text className="text-center text-[17px] font-bold text-text-primary">{title}</Text>
        {description ? (
          <Text className="mt-1.5 max-w-[360px] text-center text-sm leading-[21px] text-text-secondary">
            {description}
          </Text>
        ) : null}
        {action ? (
          <LinkPressable
            href={action.href}
            accessibilityRole="link"
            className="mt-4 min-h-[44px] flex-row items-center gap-2 rounded-full bg-brand-500/15 px-5 active:opacity-75 hover:bg-brand-500/20"
          >
            <Text className="text-sm font-semibold text-brand-300">{action.label}</Text>
            <Ionicons name="arrow-forward" size={15} color={accent.ramp[300]} accessible={false} />
          </LinkPressable>
        ) : null}
      </View>
    </GlassSurface>
  );
}
