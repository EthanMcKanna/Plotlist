import { Modal, Pressable, Text, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import * as Haptics from "expo-haptics";

import { useIsWideLayout, useWebSheetStyle } from "../lib/webLayout";
import { GlassSurface } from "./NativeGlass";

export type ActionSheetOption = {
  label: string;
  icon?: keyof typeof Ionicons.glyphMap;
  onPress: () => void;
  destructive?: boolean;
};

type ActionSheetProps = {
  visible: boolean;
  onClose: () => void;
  title?: string;
  options: ActionSheetOption[];
};

export function ActionSheet({
  visible,
  onClose,
  title,
  options,
}: ActionSheetProps) {
  // Desktop web and wide iPad windows: a centered dialog instead of an
  // edge-to-edge bottom sheet.
  const isWideLayout = useIsWideLayout();
  const sheetStyle = useWebSheetStyle(440);
  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      onRequestClose={onClose}
    >
      <Pressable
        onPress={onClose}
        className={`flex-1 bg-black/50 ${
          isWideLayout ? "justify-center px-6" : "justify-end"
        }`}
      >
        <Pressable onPress={(e) => e.stopPropagation()} style={sheetStyle}>
          <GlassSurface
            radius={28}
            variant="sheet"
            style={
              isWideLayout
                ? undefined
                : { borderBottomLeftRadius: 0, borderBottomRightRadius: 0 }
            }
            contentStyle={{ paddingBottom: isWideLayout ? 20 : 32, paddingTop: 16 }}
          >
          {/* Handle bar — decorative here (no drag gesture), so wide
              layouts drop it along with the bottom-sheet look */}
          {isWideLayout ? null : (
            <View className="mb-4 items-center">
              <View className="h-1 w-10 rounded-full bg-dark-border" />
            </View>
          )}

          {title && (
            <Text className="mb-4 px-6 text-center text-xl font-bold tracking-tight text-text-primary">
              {title}
            </Text>
          )}

          <View className="px-4">
            {options.map((option, index) => (
              <Pressable
                key={index}
                accessibilityRole="button"
                onPress={() => {
                  Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                  option.onPress();
                  onClose();
                }}
                className="flex-row items-center gap-3 rounded-xl px-4 py-4 web:transition-colors active:bg-dark-hover hover:bg-dark-hover"
              >
                {option.icon && (
                  <Ionicons
                    name={option.icon}
                    size={22}
                    color={option.destructive ? "#EF4444" : "#9BA1B0"}
                  />
                )}
                <Text
                  className={`flex-1 text-base font-medium ${
                    option.destructive ? "text-red-400" : "text-text-primary"
                  }`}
                >
                  {option.label}
                </Text>
              </Pressable>
            ))}
          </View>

          <View className="mt-2 px-4">
            <Pressable
              onPress={() => {
                Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                onClose();
              }}
              accessibilityRole="button"
              className="items-center rounded-2xl bg-dark-elevated py-4 web:transition-colors active:bg-dark-hover hover:bg-dark-hover"
            >
              <Text className="text-base font-semibold text-text-primary">
                Cancel
              </Text>
            </Pressable>
          </View>
          </GlassSurface>
        </Pressable>
      </Pressable>
    </Modal>
  );
}
