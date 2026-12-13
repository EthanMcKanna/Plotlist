import { useRef, useState } from "react";
import { Pressable, ScrollView, Text, View } from "react-native";
import { useReducedMotion } from "react-native-reanimated";
import * as Haptics from "expo-haptics";
import { PrimaryButton } from "./PrimaryButton";
import { WELCOME_SLIDES, TourStill } from "./WelcomeTourSlides";
import { useAccent } from "../lib/appearanceStore";
import { setWelcomeTourSeen } from "../lib/preferences";

export function OnboardingTour({ ctaLabel, onDone }: { ctaLabel: string; onDone: () => void }) {
  const accent = useAccent();
  const pager = useRef<ScrollView>(null);
  const finishing = useRef(false);
  const reduceMotion = useReducedMotion();
  const [width, setWidth] = useState(0);
  const [active, setActive] = useState(0);
  const last = active === WELCOME_SLIDES.length - 1;
  const finish = () => {
    if (finishing.current) return;
    finishing.current = true;
    void setWelcomeTourSeen(true);
    onDone();
  };
  const jump = (index: number) => {
    pager.current?.scrollTo({ x: width * index, animated: !reduceMotion });
  };

  return (
    <View className="flex-1 bg-[#0D0F14]">
      <View className="flex-row items-center gap-5 pl-6 pr-3">
        <View className="flex-1 flex-row gap-1.5">
          {WELCOME_SLIDES.map((slide, index) => (
            <Pressable
              key={slide.key}
              onPress={() => jump(index)}
              accessibilityRole="button"
              accessibilityLabel={`Page ${index + 1} of ${WELCOME_SLIDES.length}, ${slide.label}`}
              accessibilityState={{ selected: index === active }}
              className="min-h-[44px] flex-1 justify-center"
            >
              <View
                className="h-[3px] rounded-full"
                style={{ backgroundColor: index <= active ? accent.ramp[300] : "#343944" }}
              />
            </Pressable>
          ))}
        </View>
        <Pressable
          onPress={finish}
          accessibilityRole="button"
          accessibilityLabel="Skip the welcome tour"
          disabled={last}
          accessible={!last}
          accessibilityElementsHidden={last}
          aria-hidden={last}
          className="min-h-[48px] min-w-[60px] items-center justify-center active:opacity-70"
        >
          <Text className="text-sm font-semibold text-text-secondary">{last ? "" : "Skip"}</Text>
        </Pressable>
      </View>
      <ScrollView
        horizontal
        pagingEnabled
        ref={pager}
        bounces={false}
        showsHorizontalScrollIndicator={false}
        onLayout={(e) => {
          const next = e.nativeEvent.layout.width;
          if (next > 0 && next !== width) {
            setWidth(next);
            requestAnimationFrame(() => pager.current?.scrollTo({ x: next * active, animated: false }));
          }
        }}
        scrollEventThrottle={32}
        onScroll={(e) => {
          if (!width) return;
          const index = Math.max(
            0,
            Math.min(WELCOME_SLIDES.length - 1, Math.round(e.nativeEvent.contentOffset.x / width)),
          );
          if (index !== active) {
            setActive(index);
            void Haptics.selectionAsync();
          }
        }}
      >
        {width > 0 &&
          WELCOME_SLIDES.map((slide, index) => (
            <ScrollView
              key={slide.key}
              style={{ width }}
              contentContainerStyle={{ flexGrow: 1 }}
              accessibilityElementsHidden={index !== active}
              importantForAccessibility={index === active ? "auto" : "no-hide-descendants"}
            >
              <View style={{ flexGrow: 1, minHeight: 144 }}>
                {Math.abs(active - index) <= 1 && <TourStill index={index} />}
              </View>
              <View className="gap-3 px-6 pb-7 pt-3">
                <Text className="text-sm font-bold text-brand-300">{slide.label}</Text>
                <Text
                  accessibilityRole="header"
                  className="text-[34px] font-extrabold leading-[39px] tracking-tight text-text-primary"
                >
                  {slide.title}
                </Text>
                <Text className="text-[17px] leading-6 text-text-secondary">{slide.description}</Text>
              </View>
            </ScrollView>
          ))}
      </ScrollView>
      <View className="px-6 pb-4 pt-2">
        <PrimaryButton
          label={last ? ctaLabel : "Next"}
          onPress={last ? finish : () => jump(active + 1)}
        />
      </View>
    </View>
  );
}
