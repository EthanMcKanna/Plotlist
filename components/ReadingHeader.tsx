import { type ReactNode } from "react";
import { View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { router } from "expo-router";
import { SHOW_BACK_BUTTON } from "../lib/webLayout";
import { GlassPressable } from "./NativeGlass";
import { PageHeading } from "./PageHeading";

export function ReadingHeader({ title, action }: { title: string; action?: ReactNode }) {
  return (
    <View className="flex-row items-center gap-3 px-6 pb-2 pt-3">
      {SHOW_BACK_BUTTON && (
        <GlassPressable
          accessibilityRole="button" accessibilityLabel="Back" radius={22}
          onPress={() => router.canGoBack() ? router.back() : router.replace("/home")}
          contentStyle={{ width: 44, height: 44, alignItems: "center", justifyContent: "center" }}
        >
          <Ionicons name="chevron-back" size={20} color="#F1F3F7" />
        </GlassPressable>
      )}
      <View className="flex-1"><PageHeading>{title}</PageHeading></View>
      {action}
    </View>
  );
}
