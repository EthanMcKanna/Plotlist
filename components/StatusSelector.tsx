import { useCallback, useEffect, useState } from "react";
import { Modal, Pressable, ScrollView, Text, View, useWindowDimensions } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import * as Haptics from "expo-haptics";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import Animated, {
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  withTiming,
} from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import type { AccentTheme } from "../lib/appearance";
import { useAccent } from "../lib/appearanceStore";
import {
  useIsDesktopWeb,
  useIsWideLayout,
  useWebSheetStyle,
} from "../lib/webLayout";
import { GlassSurface } from "./NativeGlass";

type WatchStatus =
  | "watchlist"
  | "watching"
  | "caught_up"
  | "finished"
  | "paused"
  | "dropped";

type StatusSelectorProps = {
  currentStatus: WatchStatus | "completed" | undefined | null;
  onSelect: (status: WatchStatus) => void;
  onRemove?: () => void;
};

// Every displayable status, including the auto-managed tiers the server sets
// (caught_up/finished) — the button surface renders whichever the show holds.
// A function of the accent theme so the watchlist tint follows the live
// accent instead of capturing a hex at import.
const statusConfig = (accent: AccentTheme) => ({
  watchlist: {
    label: "Watchlist",
    icon: "bookmark" as const,
    iconOutline: "bookmark-outline" as const,
    color: accent.ramp[500],
    bg: accent.rgba(500, 0.13),
    description: "Save to watch later",
  },
  watching: {
    label: "Watching",
    icon: "play-circle" as const,
    iconOutline: "play-circle-outline" as const,
    color: "#A78BFA",
    bg: "rgba(167, 139, 250, 0.13)",
    description: "Currently watching",
  },
  caught_up: {
    label: "Caught Up",
    icon: "checkmark-done-circle" as const,
    iconOutline: "checkmark-done-circle-outline" as const,
    color: "#34D399",
    bg: "rgba(52, 211, 153, 0.13)",
    description: "Watched everything out so far",
  },
  finished: {
    label: "Finished",
    icon: "checkmark-circle" as const,
    iconOutline: "checkmark-circle-outline" as const,
    color: "#22C55E",
    bg: "rgba(34, 197, 94, 0.13)",
    description: "Watched the whole series",
  },
  paused: {
    label: "Paused",
    icon: "pause-circle" as const,
    iconOutline: "pause-circle-outline" as const,
    color: "#FBBF24",
    bg: "rgba(251, 191, 36, 0.13)",
    description: "Taking a break — pick it up later",
  },
  dropped: {
    label: "Dropped",
    icon: "close-circle" as const,
    iconOutline: "close-circle-outline" as const,
    color: "#EF4444",
    bg: "rgba(239, 68, 68, 0.13)",
    description: "Stopped watching",
  },
}) as const;

// The sheet offers one "Watched" choice instead of caught-up vs finished —
// the server marks every released episode watched and lands on the right
// tier for the show's air status (caught_up while it's returning, finished
// once it has ended). Which option reads as active is mapped below.
const STATUSES: WatchStatus[] = [
  "watchlist",
  "watching",
  "finished",
  "paused",
  "dropped",
];

// currentStatus → the sheet option that should light up. Legacy "completed"
// rows may still be cached client-side pre-migration.
function toSheetStatus(
  status: WatchStatus | "completed" | null | undefined,
): WatchStatus | null {
  if (!status) return null;
  if (status === "completed" || status === "caught_up") return "finished";
  return status;
}

const DISMISS_THRESHOLD = 80;

const AnimatedPressable = Animated.createAnimatedComponent(Pressable);

export function StatusSelector({
  currentStatus,
  onSelect,
  onRemove,
}: StatusSelectorProps) {
  const accent = useAccent();
  const STATUS_CONFIG = statusConfig(accent);
  const [sheetVisible, setSheetVisible] = useState(false);
  const { height } = useWindowDimensions();
  const buttonScale = useSharedValue(1);
  const sheetTranslateY = useSharedValue(height);
  const backdropOpacity = useSharedValue(0);
  const insets = useSafeAreaInsets();
  const isDesktopWeb = useIsDesktopWeb();
  const isWideLayout = useIsWideLayout();
  const sheetStyle = useWebSheetStyle(440);

  // The detail page owns the optimistic value, including rollback on failure.
  const displayStatus = currentStatus === "completed" ? "finished" : currentStatus;
  const config = displayStatus ? STATUS_CONFIG[displayStatus] : null;
  const activeSheetStatus = toSheetStatus(currentStatus);

  const openSheet = useCallback(() => {
    setSheetVisible(true);
  }, []);

  const closeSheet = useCallback(() => {
    if (!isDesktopWeb) sheetTranslateY.value = withTiming(height, { duration: 210 });
    backdropOpacity.value = withTiming(0, { duration: 210 }, (finished) => {
      if (finished) runOnJS(setSheetVisible)(false);
    });
  }, [height, isDesktopWeb, sheetTranslateY, backdropOpacity]);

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
        runOnJS(closeSheet)();
      } else {
        sheetTranslateY.value = withTiming(0, { duration: 200 });
        backdropOpacity.value = withTiming(1, { duration: 200 });
      }
    });

  const sheetAnimStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: sheetTranslateY.value }],
  }));

  const backdropAnimStyle = useAnimatedStyle(() => ({
    opacity: backdropOpacity.value,
  }));

  const handlePress = useCallback(() => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    openSheet();
  }, [openSheet]);

  const handleLongPress = useCallback(() => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    openSheet();
  }, [openSheet]);

  const handleSelectStatus = useCallback(
    (status: WatchStatus) => {
      const isReselect = status === activeSheetStatus;
      sheetTranslateY.value = height;
      backdropOpacity.value = 0;
      setSheetVisible(false);
      if (isReselect) {
        onRemove?.();
      } else {
        onSelect(status);
      }
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    },
    [activeSheetStatus, backdropOpacity, height, onSelect, onRemove, sheetTranslateY]
  );

  const buttonAnimStyle = useAnimatedStyle(() => ({
    transform: [{ scale: buttonScale.value }],
  }));

  return (
    <>
      {/* ─── Main CTA Button ─── */}
      <AnimatedPressable
        accessibilityRole="button"
        onPress={handlePress}
        onLongPress={handleLongPress}
        onPressIn={() => {
          buttonScale.value = withSpring(0.98, { damping: 20, stiffness: 300 });
        }}
        onPressOut={() => {
          buttonScale.value = withSpring(1, { damping: 20, stiffness: 300 });
        }}
        accessibilityState={{ expanded: sheetVisible }}
        accessibilityLabel={config ? "Change status, " + config.label : "Set status"}
        style={buttonAnimStyle}
      >
        <View
          className="min-h-[48px] flex-row items-center justify-center gap-2 rounded-full px-4 py-3"
          style={{ backgroundColor: config ? config.bg : "#F1F3F7" }}
        >
          <Ionicons name={config ? config.icon : "add"} size={20} color={config ? config.color : "#0D0F14"} />
          <Text className="shrink text-[16px] font-semibold" style={{ color: config ? config.color : "#0D0F14" }}>
            {config ? config.label : "Set status"}
          </Text>
          {config && <Ionicons name="chevron-down" size={15} color={config.color} />}
        </View>
      </AnimatedPressable>

      {/* ─── Bottom Sheet ─── */}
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
            <Pressable
              accessible={false}
              onPress={closeSheet}
              style={{ flex: 1 }}
            />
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
            <GlassSurface
              radius={26}
              variant="sheet"
              accessibilityViewIsModal
              onAccessibilityEscape={closeSheet}
              style={isWideLayout ? undefined : { borderBottomLeftRadius: 0, borderBottomRightRadius: 0 }}
            >
              <ScrollView
                style={{ maxHeight: Math.max(120, height - insets.top - (isWideLayout ? 56 : 12)) }}
                contentContainerStyle={{ paddingBottom: isWideLayout ? 16 : insets.bottom + 12 }}
                bounces={false}
              >
                <GestureDetector gesture={panGesture}>
                  <View collapsable={false} className="px-6 pt-3">
                    {!isDesktopWeb && <View className="h-1 w-9 self-center rounded-full bg-white/25" />}
                    <View className="mt-2 flex-row items-center justify-between">
                      <Text accessibilityRole="header" className="flex-1 text-[21px] font-bold tracking-tight text-text-primary">
                        Watch status
                      </Text>
                      <Pressable
                        accessibilityLabel="Close watch status"
                        accessibilityRole="button"
                        onPress={closeSheet}
                        className="-mr-2 h-11 w-11 items-center justify-center active:opacity-60 hover:opacity-70"
                      >
                        <Ionicons name="close" size={23} color="#CBD2DF" />
                      </Pressable>
                    </View>
                  </View>
                </GestureDetector>
                {STATUSES.map((status) => {
                  const cfg = status === "finished" && displayStatus === "caught_up"
                    ? STATUS_CONFIG.caught_up
                    : STATUS_CONFIG[status];
                  const active = status === activeSheetStatus;
                  return (
                    <Pressable
                      key={status}
                      onPress={() => handleSelectStatus(status)}
                      accessibilityRole="button"
                      accessibilityState={{ selected: active }}
                      accessibilityLabel={cfg.label}
                      accessibilityHint={active ? "Clear this status" : cfg.description}
                      className="min-h-[60px] flex-row items-center gap-4 px-6 py-3 active:opacity-60 hover:bg-white/5"
                    >
                      <Ionicons name={active ? cfg.icon : cfg.iconOutline} size={24} color={active ? cfg.color : "#C8CED9"} />
                      <View className="flex-1">
                        <Text className="text-[17px] font-semibold text-text-primary">{cfg.label}</Text>
                        <Text className="mt-0.5 text-[14px] text-text-secondary">
                          {active ? "Tap again to clear" : cfg.description}
                        </Text>
                      </View>
                      {active && <Ionicons name="checkmark" size={24} color={cfg.color} />}
                    </Pressable>
                  );
                })}
              </ScrollView>
            </GlassSurface>
          </Animated.View>
        </View>
      </Modal>
    </>
  );
}
