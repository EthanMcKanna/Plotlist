import type { ComponentProps } from "react";
import { Text, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import type { Href } from "expo-router";

import { useAccent } from "../lib/appearanceStore";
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
    <View className="items-center justify-center px-4 py-8">
      {icon ? (
        <Ionicons name={icon} size={38} color={accent.ramp[400]} style={{ marginBottom: 14 }} accessible={false} />
      ) : null}
      <Text className="text-center text-[19px] font-bold tracking-tight text-text-primary">{title}</Text>
      {description ? (
        <Text className="mt-1.5 max-w-[320px] text-center text-[15px] leading-[22px] text-text-secondary">
          {description}
        </Text>
      ) : null}
      {action ? (
        <LinkPressable
          href={action.href}
          accessibilityRole="link"
          accessibilityLabel={action.label}
          className="mt-2 min-h-[44px] max-w-full flex-row items-center justify-center gap-1.5 active:opacity-60 hover:opacity-75"
        >
          <Text className="shrink text-center text-[16px] font-semibold text-brand-300">{action.label}</Text>
          <Ionicons name="arrow-forward" size={17} color={accent.ramp[300]} accessible={false} />
        </LinkPressable>
      ) : null}
    </View>
  );
}
