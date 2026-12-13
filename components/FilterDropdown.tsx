import { useState } from "react";
import { Pressable, Text, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import * as Haptics from "expo-haptics";
import { useAccent } from "../lib/appearanceStore";
import { SheetFrame } from "./SheetFrame";

export type FilterOption = {
  value: string;
  label: string;
  count?: number;
};

type FilterDropdownProps = {
  options: FilterOption[];
  value: string;
  onChange: (value: string) => void;
};

export function FilterDropdown({ options, value, onChange }: FilterDropdownProps) {
  const [visible, setVisible] = useState(false);
  const accent = useAccent();
  const selected = options.find((option) => option.value === value) ?? options[0];
  if (!selected) return null;
  return (
    <>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded: visible }}
        accessibilityLabel={`Filter by status, ${selected.label}`}
        onPress={() => {
          void Haptics.selectionAsync();
          setVisible(true);
        }}
        className="min-h-[52px] flex-row items-center gap-2 border-b border-dark-border py-3 active:opacity-70"
      >
        <Text className="shrink text-[19px] font-semibold tracking-tight text-text-primary">
          {selected.label}
        </Text>
        <Ionicons name="chevron-down" size={16} color={accent.ramp[300]} />
        {selected.count !== undefined && (
          <Text className="ml-auto text-base tabular-nums text-text-secondary">{selected.count}</Text>
        )}
      </Pressable>
      <SheetFrame title="Filter by status" visible={visible} onClose={() => setVisible(false)}>
        {options.map((option) => {
          const active = option.value === value;
          return (
            <Pressable
              key={option.value}
              accessibilityRole="button"
              accessibilityState={{ selected: active }}
              onPress={() => {
                void Haptics.selectionAsync();
                setVisible(false);
                if (!active) onChange(option.value);
              }}
              className="min-h-[54px] flex-row items-center gap-3 border-t border-white/10 py-3 active:opacity-70"
            >
              <View style={{ width: 20 }}>
                {active && <Ionicons name="checkmark" size={20} color={accent.ramp[300]} />}
              </View>
              <Text
                className={`flex-1 text-[17px] ${active ? "font-semibold text-brand-300" : "text-text-primary"}`}
              >
                {option.label}
              </Text>
              {option.count !== undefined && (
                <Text className="text-[15px] tabular-nums text-text-secondary">{option.count}</Text>
              )}
            </Pressable>
          );
        })}
      </SheetFrame>
    </>
  );
}
