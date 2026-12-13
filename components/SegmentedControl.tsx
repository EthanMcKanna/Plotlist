import { Pressable, Text, View } from "react-native";
import * as Haptics from "expo-haptics";

type SegmentedControlProps = {
  options: { value: string; label: string }[];
  value: string;
  onChange: (value: string) => void;
};

// Draw the selection in the measured text column itself so it follows
// wrapped labels, font scaling and split-screen resizing without a layout pass.
export function SegmentedControl({ options, value, onChange }: SegmentedControlProps) {
  return (
    <View className="flex-row">
      {options.map((option) => {
        const selected = option.value === value;
        return (
          <Pressable
            key={option.value}
            onPress={() => {
              void Haptics.selectionAsync();
              onChange(option.value);
            }}
            accessibilityRole="button"
            accessibilityState={{ selected }}
            className={`min-h-[46px] flex-1 items-center justify-center border-b-2 px-1 py-2.5 active:opacity-70 ${selected ? "border-brand-300" : "border-dark-border"}`}
          >
            <Text
              className={`text-center text-sm ${selected ? "font-bold text-text-primary" : "font-medium text-text-secondary"}`}
            >
              {option.label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}
