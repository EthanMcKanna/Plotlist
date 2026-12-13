import { Platform, StyleSheet, Text, View } from "react-native";
import { BlurView } from "expo-blur";
import { Ionicons } from "@expo/vector-icons";
import * as Haptics from "expo-haptics";
import Animated, {
  Extrapolation,
  interpolate,
  type SharedValue,
  useAnimatedStyle,
} from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { useAccent } from "../lib/appearanceStore";
import { Avatar } from "./Avatar";
import { LinkPressable } from "./LinkPressable";

type HomeTopBarProps = {
  scrollY: SharedValue<number>;
  displayName?: string | null;
  username?: string | null;
  avatarUrl?: string | null;
  notificationCount?: number;
};

export const HOME_TOP_BAR_HEIGHT = 48;
export const HOME_TOP_BAR_SCROLL_GUARD_HEIGHT = 18;
export const HOME_TOP_BAR_TITLE_SCALE_START = 24;
export const HOME_TOP_BAR_TITLE_SCALE_END = 88;

export function getHomeTopBarTitleScale(scrollOffset: number) {
  "worklet";
  return interpolate(
    scrollOffset,
    [HOME_TOP_BAR_TITLE_SCALE_START, HOME_TOP_BAR_TITLE_SCALE_END],
    [1, 0.84],
    Extrapolation.CLAMP,
  );
}

export function getHomeTopBarGreeting(now: Date) {
  const hour = now.getHours();
  if (hour < 5) return "Late night";
  if (hour < 12) return "Good morning";
  if (hour < 17) return "Good afternoon";
  if (hour < 22) return "Good evening";
  return "Tonight";
}

export function getHomeTopBarFirstName(displayName?: string | null) {
  const source = displayName?.trim() || "";
  if (!source) return null;
  const normalized = source.toLowerCase();
  if (normalized === "plotlist" || normalized.startsWith("plotlist ")) return null;
  const first = source.split(/\s+/)[0];
  return first || null;
}

export function getHomeTopBarGreetingLine(
  now: Date,
  displayName?: string | null,
) {
  const greeting = getHomeTopBarGreeting(now);
  const firstName = getHomeTopBarFirstName(displayName);
  return firstName ? `${greeting}, ${firstName}` : greeting;
}

export function getHomeTopBarNotificationsAccessibilityLabel(
  notificationCount = 0,
) {
  if (notificationCount <= 0) return "Notifications";
  return `Notifications, ${notificationCount} unread`;
}

export function getHomeTopBarNotificationsBadgeLabel(notificationCount = 0) {
  if (notificationCount <= 0) return null;
  return notificationCount > 99 ? "99+" : String(notificationCount);
}

export function HomeTopBar({
  scrollY,
  displayName,
  avatarUrl,
  notificationCount = 0,
}: HomeTopBarProps) {
  const insets = useSafeAreaInsets();
  const accent = useAccent();
  const firstName = getHomeTopBarFirstName(displayName);

  // Blur opacity ramps in over the first 80px of scroll.
  const blurStyle = useAnimatedStyle(() => ({
    opacity: interpolate(scrollY.value, [0, 80], [0, 1], Extrapolation.CLAMP),
  }));
  const titleStyle = useAnimatedStyle(() => ({
    transform: [{ scale: getHomeTopBarTitleScale(scrollY.value) }],
  }));

  return (
    <View
      testID="home-topbar"
      style={[
        styles.container,
        styles.pointerBoxNone,
        {
          paddingTop: insets.top,
          height:
            insets.top +
            HOME_TOP_BAR_HEIGHT +
            HOME_TOP_BAR_SCROLL_GUARD_HEIGHT,
        },
      ]}
    >
      <Animated.View
        testID="home-topbar-scroll-scrim"
        style={[StyleSheet.absoluteFill, blurStyle, styles.pointerNone]}
      >
        <BlurView intensity={60} tint="dark" style={StyleSheet.absoluteFill} />
        <View style={styles.blurFloor} />
        <View style={styles.blurHairline} />
      </Animated.View>

      <View style={styles.row}>
        <LinkPressable
          href="/profile"
          onPress={() => Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light)}
          testID="home-topbar-profile"
          style={styles.actionButton}
          accessibilityRole="button"
          accessibilityLabel="Open profile"
          className="active:opacity-80 hover:opacity-80 web:transition-opacity"
        >
          <Avatar uri={avatarUrl} label={firstName ?? "Me"} size={36} />
        </LinkPressable>

        <View style={[styles.middle, styles.pointerNone]}>
          <Animated.View
            testID="home-topbar-title"
            style={titleStyle}
            pointerEvents="none"
            accessibilityElementsHidden
            aria-hidden={true}
            importantForAccessibility="no-hide-descendants"
          >
            <Text
              numberOfLines={1}
              style={styles.title}
              accessible={false}
            >
              Plotlist
            </Text>
          </Animated.View>
        </View>

        {/* The release rail disappears on a quiet week. Keep Calendar
            reachable even when there is nothing scheduled. */}
        <LinkPressable
          href="/calendar"
          onPress={() => Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light)}
          testID="home-topbar-calendar"
          accessibilityRole="button"
          accessibilityLabel="Open release calendar"
          {...(Platform.OS === "web" ? { title: "Release calendar" } : null)}
          style={styles.actionButton}
          className="active:opacity-70 hover:opacity-70 web:transition-opacity"
        >
          <Ionicons name="calendar-outline" size={22} color="#F1F3F7" accessible={false} />
        </LinkPressable>
        <LinkPressable
          href="/notifications"
          onPress={() => Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light)}
          testID="home-topbar-notifications"
          accessibilityRole="button"
          accessibilityLabel={getHomeTopBarNotificationsAccessibilityLabel(notificationCount)}
          {...(Platform.OS === "web" ? { title: "Notifications" } : null)}
          style={styles.actionButton}
          className="active:opacity-70 hover:opacity-70 web:transition-opacity"
        >
          <Ionicons
            name="notifications-outline"
            size={24}
            color="#F1F3F7"
            accessible={false}
            accessibilityElementsHidden
            aria-hidden={true}
            importantForAccessibility="no"
          />
          {notificationCount > 0 ? (
            <View
              style={[styles.badge, { backgroundColor: accent.ramp[400] }]}
              pointerEvents="none"
            >
              <Text style={styles.badgeText} accessible={false}>
                {getHomeTopBarNotificationsBadgeLabel(notificationCount)}
              </Text>
            </View>
          ) : null}
        </LinkPressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    left: 0,
    position: "absolute",
    right: 0,
    top: 0,
    zIndex: 50,
  },
  blurFloor: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: "rgba(13,15,20,0.88)",
  },
  blurHairline: {
    backgroundColor: "rgba(255,255,255,0.06)",
    bottom: 0,
    height: StyleSheet.hairlineWidth,
    left: 0,
    position: "absolute",
    right: 0,
  },
  row: {
    alignItems: "center",
    flexDirection: "row",
    gap: 4,
    height: HOME_TOP_BAR_HEIGHT,
    paddingHorizontal: 18,
  },
  middle: {
    // Balance the additional action and gap on the trailing side.
    paddingStart: 48,
    alignItems: "center",
    flex: 1,
    height: HOME_TOP_BAR_HEIGHT,
    justifyContent: "center",
  },
  title: {
    color: "#F1F3F7",
    fontSize: 21,
    fontWeight: "900",
    letterSpacing: -0.8,
  },
  actionButton: {
    alignItems: "center",
    height: 44,
    justifyContent: "center",
    width: 44,
  },
  badge: {
    alignItems: "center",
    borderRadius: 8,
    height: 16,
    justifyContent: "center",
    minWidth: 16,
    paddingHorizontal: 4,
    position: "absolute",
    right: 4,
    top: 4,
  },
  badgeText: {
    color: "#0B0D12",
    fontSize: 10,
    fontWeight: "800",
    letterSpacing: -0.2,
  },
  pointerBoxNone: {
    pointerEvents: "box-none",
  },
  pointerNone: {
    pointerEvents: "none",
  },
});
