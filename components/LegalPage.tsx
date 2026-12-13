import { useRef, useState } from "react";
import { Pressable, ScrollView, Text, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useReducedMotion } from "react-native-reanimated";
import { ReadingHeader } from "./ReadingHeader";
import { Screen } from "./Screen";

export type LegalSection = {
  heading?: string;
  paragraphs: string[];
};

// Shared scaffold for the terms / privacy / guidelines screens: back button,
// title, updated date, then plain readable sections.
export function LegalPage({
  title,
  updated,
  intro,
  sections,
}: {
  title: string;
  updated: string;
  intro?: string;
  sections: LegalSection[];
}) {
  const scroll = useRef<ScrollView>(null);
  const positions = useRef<number[]>([]);
  const [expanded, setExpanded] = useState(false);
  const reduceMotion = useReducedMotion();
  const jump = (y: number) => scroll.current?.scrollTo({ y, animated: !reduceMotion });
  return (
    <Screen scroll scrollRef={scroll} webMaxWidth={740}>
      <ReadingHeader title={title} />
      <View className="px-6 pb-6 pt-2">
        <Text className="text-sm text-text-secondary">Last updated {updated}</Text>
        {intro && (
          <Text selectable className="mt-5 text-lg leading-7 text-text-primary">
            {intro}
          </Text>
        )}
        {sections.some((section) => section.heading) && (
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ expanded }}
            onPress={() => setExpanded((value) => !value)}
            className="mt-4 min-h-[46px] flex-row items-center gap-2 active:opacity-70"
          >
            <Text className="text-base font-semibold text-brand-300">Contents</Text>
            <Ionicons name={expanded ? "chevron-up" : "chevron-down"} color="#BBC2D0" size={16} />
          </Pressable>
        )}
        {expanded &&
          sections.map(
            (section, index) =>
              section.heading && (
                <Pressable
                  key={index}
                  accessibilityRole="button"
                  onPress={() => jump(positions.current[index] ?? 0)}
                  className="min-h-[44px] flex-row items-center gap-4 py-2 active:opacity-60"
                >
                  <Text className="text-sm tabular-nums text-text-secondary">
                    {String(index + 1).padStart(2, "0")}
                  </Text>
                  <Text className="flex-1 text-base font-medium text-text-primary">
                    {section.heading}
                  </Text>
                </Pressable>
              ),
          )}
      </View>
      {sections.map(({ heading, paragraphs }, index) => (
        <View
          key={index}
          onLayout={(event) => {
            positions.current[index] = event.nativeEvent.layout.y;
          }}
          className="mx-6 gap-3 border-t border-dark-border py-6"
        >
          {heading && (
            <Text
              accessibilityRole="header"
              className="text-[22px] font-bold leading-7 tracking-tight text-text-primary"
            >
              {heading}
            </Text>
          )}
          {paragraphs.map((paragraph, i) => (
            <Text key={i} selectable className="text-base leading-[26px] text-[#C1C9D7]">
              {paragraph}
            </Text>
          ))}
        </View>
      ))}
      <Pressable
        accessibilityRole="button"
        onPress={() => jump(0)}
        className="mx-6 mb-10 min-h-[48px] justify-center"
      >
        <Text className="text-base font-semibold text-brand-300">Back to top</Text>
      </Pressable>
    </Screen>
  );
}
