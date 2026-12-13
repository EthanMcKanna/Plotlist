import { Pressable, Text } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import * as Haptics from "expo-haptics";

import { SheetFrame } from "./SheetFrame";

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

export function ActionSheet({ visible, onClose, title, options }: ActionSheetProps) {
  return (
    <SheetFrame visible={visible} onClose={onClose} title={title ?? "Options"}>
      {options.map((option, index) => (
        <Pressable
          key={`${option.label}-${index}`}
          accessibilityRole="button"
          accessibilityLabel={option.label}
          onPress={() => {
            void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
            option.onPress();
            onClose();
          }}
          className="min-h-[56px] flex-row items-center gap-4 border-t border-white/10 py-3 hover:opacity-80 active:opacity-60"
        >
          {option.icon && (
            <Ionicons name={option.icon} size={21} color={option.destructive ? "#FB9393" : "#BEC6D3"} />
          )}
          <Text
            className={`flex-1 text-[17px] font-medium ${option.destructive ? "text-red-400" : "text-text-primary"}`}
          >
            {option.label}
          </Text>
        </Pressable>
      ))}
    </SheetFrame>
  );
}
