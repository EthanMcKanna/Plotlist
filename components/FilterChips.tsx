import { ScrollView, Text } from "react-native";

import { useAccent } from "../lib/appearanceStore";
import { GlassPressable } from "./NativeGlass";

export type FilterOption = {
  value: string;
  label: string;
  count?: number;
};

type FilterChipsProps = {
  options: FilterOption[];
  value: string;
  onChange: (value: string) => void;
};

export function FilterChips({ options, value, onChange }: FilterChipsProps) {
  const accent = useAccent();
  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      contentContainerStyle={{ gap: 8 }}
    >
      {options.map((option) => {
        const isSelected = option.value === value;
        return (
          <GlassPressable
            key={option.value}
            onPress={() => onChange(option.value)}
            radius={999}
            accessibilityRole="button"
            accessibilityState={{ selected: isSelected }}
            variant={isSelected ? "accent" : "surface"}
            fallbackColor={isSelected ? accent.rgba(500, 0.16) : undefined}
            contentStyle={{
              alignItems: "center",
              flexDirection: "row",
              minHeight: 44,
              paddingHorizontal: 16,
              paddingVertical: 8,
            }}
          >
            <Text
              className={`text-sm font-medium ${
                isSelected ? "text-brand-300" : "text-text-secondary"
              }`}
            >
              {option.label}
            </Text>
            {option.count !== undefined && (
              <Text
                className={`ml-1.5 text-xs ${
                  isSelected ? "text-brand-200" : "text-text-tertiary"
                }`}
              >
                {option.count}
              </Text>
            )}
          </GlassPressable>
        );
      })}
    </ScrollView>
  );
}
