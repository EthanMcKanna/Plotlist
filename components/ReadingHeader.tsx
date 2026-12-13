import { type ReactNode } from "react";
import { View, Text } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { router } from "expo-router";
import { SHOW_BACK_BUTTON } from "../lib/webLayout";
import { GlassPressable } from "./NativeGlass";
import { PageHeading } from "./PageHeading";

export function ReadingHeader({
  title,
  action,
  subtitle,
  onBack,
}: {
  title: string;
  action?: ReactNode;
  subtitle?: ReactNode;
  onBack?: () => void;
}) {
  return (
    <View className="flex-row items-center gap-3 px-6 pb-2 pt-3">
      <ReadingBackButton onBack={onBack} />
      <View className="flex-1">
        <PageHeading>{title}</PageHeading>
        {subtitle ? (
          <Text numberOfLines={2} className="mt-0.5 text-[15px] leading-5 text-text-secondary">
            {subtitle}
          </Text>
        ) : null}
      </View>
      {action}
    </View>
  );
}

export function ReadingBackButton({ onBack }: { onBack?: () => void }) {
  if (!SHOW_BACK_BUTTON) return null;
  return (
    <GlassPressable
      accessibilityRole="button"
      accessibilityLabel="Go back"
      radius={22}
      onPress={onBack ?? (() => (router.canGoBack() ? router.back() : router.replace("/home")))}
      contentStyle={{ width: 44, height: 44, alignItems: "center", justifyContent: "center" }}
    >
      <Ionicons name="chevron-back" size={20} color="#F1F3F7" />
    </GlassPressable>
  );
}
