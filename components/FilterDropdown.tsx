import { useCallback, useEffect, useState } from "react";
import { Dimensions, Modal, Platform, Pressable, Text, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import * as Haptics from "expo-haptics";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import Animated, {
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import {
  useIsDesktopWeb,
  useIsWideLayout,
  useWebSheetStyle,
} from "../lib/webLayout";
import { GlassSurface } from "./NativeGlass";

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

const DISMISS_THRESHOLD = 80;
const SCREEN_HEIGHT = Dimensions.get("window").height;

export function FilterDropdown({ options, value, onChange }: FilterDropdownProps) {
  const [sheetVisible, setSheetVisible] = useState(false);
  const sheetTranslateY = useSharedValue(SCREEN_HEIGHT);
  const backdropOpacity = useSharedValue(0);
  const insets = useSafeAreaInsets();

  const selectedOption = options.find((o) => o.value === value) ?? options[0];
  const isDesktopWeb = useIsDesktopWeb();
  const isWideLayout = useIsWideLayout();
  const sheetStyle = useWebSheetStyle(440);

  const closeSheet = useCallback(() => {
    if (!isDesktopWeb) {
      sheetTranslateY.value = withTiming(SCREEN_HEIGHT, { duration: 250 });
    }
    backdropOpacity.value = withTiming(0, { duration: 250 });
    setTimeout(() => setSheetVisible(false), 260);
  }, [isDesktopWeb, sheetTranslateY, backdropOpacity]);

  useEffect(() => {
    if (sheetVisible) {
      // Desktop web shows a centered dialog that fades in; phones and iPad
      // keep the slide-from-bottom sheet.
      sheetTranslateY.value = isDesktopWeb ? 0 : withTiming(0, { duration: 300 });
      backdropOpacity.value = withTiming(1, { duration: 200 });
    }
  }, [sheetVisible, isDesktopWeb, sheetTranslateY, backdropOpacity]);

  const panGesture = Gesture.Pan()
    // Mouse drags on desktop web must not drag the dialog around; touch
    // drag-dismiss stays on phones and iPad.
    .enabled(!isDesktopWeb)
    .onUpdate((e) => {
      if (e.translationY > 0) {
        sheetTranslateY.value = e.translationY;
        backdropOpacity.value = Math.max(
          0,
          1 - e.translationY / (DISMISS_THRESHOLD * 3)
        );
      }
    })
    .onEnd((e) => {
      if (e.translationY > DISMISS_THRESHOLD || e.velocityY > 500) {
        sheetTranslateY.value = withTiming(SCREEN_HEIGHT, { duration: 200 });
        backdropOpacity.value = withTiming(0, { duration: 200 });
        runOnJS(setSheetVisible)(false);
      } else {
        sheetTranslateY.value = withTiming(0, { duration: 200 });
        backdropOpacity.value = withTiming(1, { duration: 200 });
      }
    });

  const sheetAnimStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: sheetTranslateY.value }],
    opacity: isDesktopWeb ? backdropOpacity.value : 1,
  }));

  const backdropAnimStyle = useAnimatedStyle(() => ({
    opacity: backdropOpacity.value,
  }));

  const handleOpen = useCallback(() => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    setSheetVisible(true);
  }, []);

  const handleSelect = useCallback(
    (option: FilterOption) => {
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
      onChange(option.value);
      closeSheet();
    },
    [onChange, closeSheet]
  );

  return (
    <>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded: sheetVisible }}
        onPress={handleOpen}
        className="flex-row min-h-[50px] items-center justify-between rounded-2xl border border-dark-border bg-dark-card px-4 py-3 web:transition-colors hover:bg-dark-hover active:bg-dark-hover"
      >
        <View className="flex-row items-center gap-2">
          <Text className="text-sm font-semibold text-text-primary">
            {selectedOption.label}
          </Text>
          {selectedOption.count !== undefined && (
            <View className="rounded-full bg-dark-elevated px-2 py-0.5">
              <Text className="text-xs font-semibold text-text-secondary">
                {selectedOption.count}
              </Text>
            </View>
          )}
        </View>
        <Ionicons name="chevron-down" size={18} color="#9BA1B0" />
      </Pressable>

      <Modal
        visible={sheetVisible}
        transparent
        animationType="none"
        onRequestClose={closeSheet}
        statusBarTranslucent
      >
        <View
          style={{
            flex: 1,
            justifyContent: isDesktopWeb ? "center" : "flex-end",
          }}
        >
          {/* Backdrop */}
          <Animated.View
            style={[
              {
                position: "absolute",
                top: 0,
                left: 0,
                right: 0,
                bottom: 0,
                backgroundColor: "rgba(0,0,0,0.6)",
              },
              backdropAnimStyle,
            ]}
          >
            <Pressable onPress={closeSheet} style={{ flex: 1 }} />
          </Animated.View>

          {/* Sheet */}
          <Animated.View
            style={[
              sheetAnimStyle,
              sheetStyle,
              // Wide iPad keeps its floating bottom sheet (pre-dialog look);
              // desktop web is centered so no bottom float.
              isWideLayout && !isDesktopWeb ? { marginBottom: 24 } : null,
            ]}
          >
            <GestureDetector gesture={panGesture}>
              <Animated.View>
                <GlassSurface
                  radius={28}
                  variant="sheet"
                  style={{
                    borderTopLeftRadius: 24,
                    borderTopRightRadius: 24,
                    borderBottomLeftRadius: isWideLayout ? 24 : 0,
                    borderBottomRightRadius: isWideLayout ? 24 : 0,
                  }}
                  contentStyle={{
                    paddingTop: 12,
                    paddingBottom: isWideLayout ? 20 : insets.bottom + 20,
                  }}
                >
                  {/* Handle — swipe affordance; the sheet stays
                      drag-dismissable on iPad, so only desktop web hides it */}
                  {isDesktopWeb ? null : (
                    <View
                      style={{
                        alignItems: "center",
                        paddingVertical: 8,
                        marginBottom: 12,
                      }}
                    >
                      <View
                        style={{
                          width: 36,
                          height: 4,
                          borderRadius: 2,
                          backgroundColor: "#3A3E48",
                        }}
                      />
                    </View>
                  )}

                  <Text
                    style={{
                      fontSize: 18,
                      fontWeight: "700",
                      color: "#F1F3F7",
                      paddingHorizontal: 24,
                      marginBottom: 16,
                    }}
                  >
                    Filter by status
                  </Text>

                  {/* Options */}
                  <View style={{ paddingHorizontal: 16 }}>
                    {options.map((option) => {
                      const isSelected = option.value === value;
                      return (
                        <Pressable
                          key={option.value}
                          accessibilityRole="button"
                          accessibilityState={{ selected: isSelected }}
                          onPress={() => handleSelect(option)}
                          style={(state) => [
                            {
                              marginBottom: 4,
                              backgroundColor: isSelected
                                ? "rgba(42, 46, 56, 0.8)"
                                : "transparent",
                              borderRadius: 14,
                              paddingVertical: 14,
                              paddingHorizontal: 18,
                              flexDirection: "row",
                              alignItems: "center",
                            },
                            Platform.OS === "web" &&
                            (state as { hovered?: boolean }).hovered &&
                            !isSelected
                              ? { backgroundColor: "rgba(42, 46, 56, 0.5)" }
                              : null,
                          ]}
                        >
                          <Text
                            style={{
                              fontSize: 16,
                              fontWeight: "600",
                              color: isSelected ? "#F1F3F7" : "#9BA1B0",
                              flex: 1,
                            }}
                          >
                            {option.label}
                          </Text>
                          <View
                            style={{
                              flexDirection: "row",
                              alignItems: "center",
                              gap: 8,
                            }}
                          >
                            {option.count !== undefined && (
                              <Text
                                style={{
                                  fontSize: 14,
                                  fontWeight: "600",
                                  color: "#9BA1B0",
                                }}
                              >
                                {option.count}
                              </Text>
                            )}
                            {isSelected && (
                              <View
                                style={{
                                  width: 26,
                                  height: 26,
                                  borderRadius: 13,
                                  backgroundColor: "rgba(155, 161, 176, 0.2)",
                                  alignItems: "center",
                                  justifyContent: "center",
                                }}
                              >
                                <Ionicons
                                  name="checkmark"
                                  size={16}
                                  color="#9BA1B0"
                                />
                              </View>
                            )}
                          </View>
                        </Pressable>
                      );
                    })}
                  </View>
                </GlassSurface>
              </Animated.View>
            </GestureDetector>
          </Animated.View>
        </View>
      </Modal>
    </>
  );
}
