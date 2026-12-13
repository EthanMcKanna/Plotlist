import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from "react";
import {
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
  type LayoutChangeEvent,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
  type ScrollViewProps,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";

import { RAIL_REVEAL_THRESHOLD_PX, isRailNearEnd } from "../lib/railWindow";
import { useIsDesktopWeb } from "../lib/webLayout";

type HorizontalRailProps = {
  children: ReactNode;
  /** Keep desktop controls beside small tap targets instead of covering them on hover. */
  sideControls?: boolean;
  scrollRef?: RefObject<ScrollView | null>;
  contentContainerStyle?: ScrollViewProps["contentContainerStyle"];
  snapToInterval?: number;
  decelerationRate?: ScrollViewProps["decelerationRate"];
  accessibilityLabel?: string;
  testID?: string;
  /**
   * Called when the trailing edge of the viewport comes within
   * `endReachedThresholdPx` of the end of the content — on scroll, and also
   * when the content does not overflow the viewport at all (a rail whose
   * mounted items fit on screen can never scroll to its end). Rails use it
   * to reveal their next batch of items.
   */
  onEndReached?: () => void;
  endReachedThresholdPx?: number;
};

// Horizontal ScrollView that shows hover scroll-arrows on desktop web, where
// drag-to-scroll isn't a mouse gesture. Native renders the plain ScrollView.
// Arrow visibility reads the DOM at hover/scroll time instead of caching
// layout events, which go stale when a hidden tab screen is re-shown.
export function HorizontalRail({
  children,
  scrollRef: providedRef,
  sideControls = false,
  contentContainerStyle,
  snapToInterval,
  decelerationRate,
  accessibilityLabel,
  testID,
  onEndReached,
  endReachedThresholdPx = RAIL_REVEAL_THRESHOLD_PX,
}: HorizontalRailProps) {
  const isDesktopWeb = useIsDesktopWeb();
  const reserveControls = isDesktopWeb && sideControls;
  const internalRef = useRef<ScrollView>(null);
  const scrollRef = providedRef ?? internalRef;
  const [overflow, setOverflow] = useState(false);
  const [hovered, setHovered] = useState(false);
  const [focusWithin, setFocusWithin] = useState(false);
  const [canScrollLeft, setCanScrollLeft] = useState(false);
  const [canScrollRight, setCanScrollRight] = useState(false);
  // Mirrors of the arrow state so the ~15/s scroll handler can skip setState
  // entirely when nothing changed instead of re-rendering the rail.
  const canScrollLeftRef = useRef(canScrollLeft);
  const canScrollRightRef = useRef(canScrollRight);
  // Last known viewport/content widths so end-reached can be evaluated when
  // either changes (content growing after a reveal, or first layout), not
  // only on scroll events.
  const layoutWidthRef = useRef(0);
  const contentWidthRef = useRef(0);
  const offsetXRef = useRef(0);
  const onEndReachedRef = useRef(onEndReached);
  onEndReachedRef.current = onEndReached;

  const getScrollNode = useCallback((): HTMLElement | null => {
    const ref = scrollRef.current as unknown as {
      getScrollableNode?: () => HTMLElement;
    } | null;
    return ref?.getScrollableNode?.() ?? null;
  }, [scrollRef]);

  const checkEndReached = useCallback(() => {
    const handler = onEndReachedRef.current;
    if (!handler) return;
    if (
      isRailNearEnd(
        {
          offsetX: offsetXRef.current,
          layoutWidth: layoutWidthRef.current,
          contentWidth: contentWidthRef.current,
        },
        endReachedThresholdPx,
      )
    ) {
      handler();
    }
  }, [endReachedThresholdPx]);

  const recomputeArrows = useCallback(() => {
    const node = getScrollNode();
    if (!node) return;
    // Measure against the full wrapper so removing the controls after a
    // resize doesn't depend on whether the narrower viewport still overflows.
    if (reserveControls) {
      const fullWidth = node.parentElement?.clientWidth ?? node.clientWidth;
      if (fullWidth > 0) setOverflow(node.scrollWidth > fullWidth + 4);
    }
    const nextLeft = node.scrollLeft > 4;
    const nextRight = node.scrollLeft + node.clientWidth < node.scrollWidth - 4;
    if (nextLeft !== canScrollLeftRef.current) {
      canScrollLeftRef.current = nextLeft;
      setCanScrollLeft(nextLeft);
    }
    if (nextRight !== canScrollRightRef.current) {
      canScrollRightRef.current = nextRight;
      setCanScrollRight(nextRight);
    }
  }, [getScrollNode, reserveControls]);

  const scrollByPage = useCallback(
    (direction: 1 | -1) => {
      const node = getScrollNode();
      if (!node) return;
      const page = Math.max(node.clientWidth * 0.9, 240);
      const from = node.scrollLeft;
      const target = Math.max(from + direction * page, 0);
      scrollRef.current?.scrollTo({ x: target, animated: true });
      // Environments without smooth scrolling (or reduced motion) ignore the
      // animated scroll — jump directly if nothing moved.
      setTimeout(() => {
        if (Math.abs(node.scrollLeft - from) < 2) {
          node.scrollLeft = target;
        }
      }, 320);
    },
    [getScrollNode, scrollRef],
  );

  const handleScroll = useCallback(
    (event: NativeSyntheticEvent<NativeScrollEvent>) => {
      if (isDesktopWeb) recomputeArrows();
      if (!onEndReachedRef.current) return;
      const { contentOffset, layoutMeasurement, contentSize } = event.nativeEvent;
      offsetXRef.current = contentOffset?.x ?? 0;
      if (layoutMeasurement?.width) layoutWidthRef.current = layoutMeasurement.width;
      if (contentSize?.width) contentWidthRef.current = contentSize.width;
      checkEndReached();
    },
    [checkEndReached, isDesktopWeb, recomputeArrows],
  );
  const handleLayout = useCallback(
    (event: LayoutChangeEvent) => {
      layoutWidthRef.current = event.nativeEvent.layout.width;
      if (reserveControls) recomputeArrows();
      checkEndReached();
    },
    [checkEndReached, reserveControls, recomputeArrows],
  );
  const handleContentSizeChange = useCallback(
    (contentWidth: number) => {
      contentWidthRef.current = contentWidth;
      checkEndReached();
      // Content grew (a reveal): the right arrow may have come back.
      if (isDesktopWeb) recomputeArrows();
    },
    [checkEndReached, isDesktopWeb, recomputeArrows],
  );
  const wantsScrollEvents = isDesktopWeb || Boolean(onEndReached);

  const rail = (
    <ScrollView
      ref={scrollRef}
      accessibilityLabel={accessibilityLabel}
      testID={testID}
      horizontal
      showsHorizontalScrollIndicator={false}
      contentContainerStyle={contentContainerStyle}
      decelerationRate={decelerationRate}
      snapToInterval={isDesktopWeb ? undefined : snapToInterval}
      snapToAlignment={snapToInterval ? "start" : undefined}
      onScroll={wantsScrollEvents ? handleScroll : undefined}
      onLayout={onEndReached || reserveControls ? handleLayout : undefined}
      onContentSizeChange={onEndReached || reserveControls ? handleContentSizeChange : undefined}
      scrollEventThrottle={64}
    >
      {children}
    </ScrollView>
  );

  if (!isDesktopWeb) {
    return rail;
  }

  if (reserveControls) {
    return (
      <View style={[styles.wrap, overflow && styles.gutters]}>
        {overflow && canScrollLeft ? <RailArrow direction={-1} onPress={scrollByPage} /> : null}
        {rail}
        {overflow && canScrollRight ? <RailArrow direction={1} onPress={scrollByPage} /> : null}
      </View>
    );
  }

  const hoverProps = {
    onMouseEnter: () => {
      setHovered(true);
      recomputeArrows();
    },
    onMouseLeave: () => setHovered(false),
    // Keyboard users tab into the rail's cards; React focus events bubble,
    // so the wrapper sees focus-within and reveals the arrows like hover.
    onFocus: () => {
      setFocusWithin(true);
      recomputeArrows();
    },
    onBlur: () => setFocusWithin(false),
  } as Record<string, unknown>;

  const arrowsVisible = hovered || focusWithin;

  return (
    <View style={styles.wrap} {...hoverProps}>
      {rail}
      {arrowsVisible && canScrollLeft ? (
        <RailArrow direction={-1} onPress={scrollByPage} />
      ) : null}
      {arrowsVisible && canScrollRight ? (
        <RailArrow direction={1} onPress={scrollByPage} />
      ) : null}
    </View>
  );
}

// Web-only arrows for rails we can't render through HorizontalRail (e.g.
// horizontal FlashLists). Wraps the rail and drives whichever descendant
// actually overflows horizontally. Native returns children untouched.
export function RailArrowsBox({ children }: { children: ReactNode }) {
  const isDesktopWeb = useIsDesktopWeb();
  const wrapRef = useRef<View>(null);
  const [hovered, setHovered] = useState(false);
  const [focusWithin, setFocusWithin] = useState(false);
  const [canScrollLeft, setCanScrollLeft] = useState(false);
  const [canScrollRight, setCanScrollRight] = useState(false);
  // Same skip-when-unchanged guard as HorizontalRail: the wheel/trackpad
  // scroll listener fires ~15/s and must not re-render the rail every tick.
  const canScrollLeftRef = useRef(canScrollLeft);
  const canScrollRightRef = useRef(canScrollRight);

  const getScrollNode = useCallback((): HTMLElement | null => {
    const host = wrapRef.current as unknown as HTMLElement | null;
    if (!host || typeof host.querySelectorAll !== "function") return null;
    if (host.scrollWidth > host.clientWidth + 8) return host;
    for (const el of Array.from(host.querySelectorAll("div"))) {
      if (el.scrollWidth > el.clientWidth + 8) return el as HTMLElement;
    }
    return null;
  }, []);

  const recomputeArrows = useCallback(() => {
    const node = getScrollNode();
    const nextLeft = node ? node.scrollLeft > 4 : false;
    const nextRight = node
      ? node.scrollLeft + node.clientWidth < node.scrollWidth - 4
      : false;
    if (nextLeft !== canScrollLeftRef.current) {
      canScrollLeftRef.current = nextLeft;
      setCanScrollLeft(nextLeft);
    }
    if (nextRight !== canScrollRightRef.current) {
      canScrollRightRef.current = nextRight;
      setCanScrollRight(nextRight);
    }
  }, [getScrollNode]);

  const scrollByPage = useCallback(
    (direction: 1 | -1) => {
      const node = getScrollNode();
      if (!node) return;
      const page = Math.max(node.clientWidth * 0.9, 240);
      const from = node.scrollLeft;
      const target = Math.max(from + direction * page, 0);
      node.scrollTo?.({ left: target, behavior: "smooth" });
      setTimeout(() => {
        if (Math.abs(node.scrollLeft - from) < 2) {
          node.scrollLeft = target;
        }
        recomputeArrows();
      }, 320);
    },
    [getScrollNode, recomputeArrows],
  );

  const arrowsVisible = hovered || focusWithin;

  // Track scrolls while hovered so wheel/trackpad scrolling updates arrows.
  useEffect(() => {
    if (!arrowsVisible) return;
    const node = getScrollNode();
    if (!node) return;
    node.addEventListener("scroll", recomputeArrows, { passive: true });
    return () => node.removeEventListener("scroll", recomputeArrows);
  }, [arrowsVisible, getScrollNode, recomputeArrows]);

  if (!isDesktopWeb) {
    return <>{children}</>;
  }

  const hoverProps = {
    onMouseEnter: () => {
      setHovered(true);
      recomputeArrows();
    },
    onMouseLeave: () => setHovered(false),
    // Keyboard users tab into the rail's cards; React focus events bubble,
    // so the wrapper sees focus-within and reveals the arrows like hover.
    onFocus: () => {
      setFocusWithin(true);
      recomputeArrows();
    },
    onBlur: () => setFocusWithin(false),
  } as Record<string, unknown>;

  return (
    <View ref={wrapRef} style={styles.wrap} {...hoverProps}>
      {children}
      {arrowsVisible && canScrollLeft ? (
        <RailArrow direction={-1} onPress={scrollByPage} />
      ) : null}
      {arrowsVisible && canScrollRight ? (
        <RailArrow direction={1} onPress={scrollByPage} />
      ) : null}
    </View>
  );
}

function RailArrow({
  direction,
  onPress,
}: {
  direction: 1 | -1;
  onPress: (direction: 1 | -1) => void;
}) {
  return (
    <Pressable
      onPress={() => onPress(direction)}
      accessibilityRole="button"
      accessibilityLabel={direction === 1 ? "Scroll right" : "Scroll left"}
      {...(Platform.OS === "web"
        ? { title: direction === 1 ? "Scroll right" : "Scroll left" }
        : null)}
      style={[styles.arrow, direction === 1 ? styles.arrowRight : styles.arrowLeft]}
      className="opacity-85 hover:opacity-100 active:opacity-100"
    >
      <Ionicons
        name={direction === 1 ? "chevron-forward" : "chevron-back"}
        size={20}
        color="#F1F3F7"
        accessible={false}
        aria-hidden={true}
      />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  wrap: {
    position: "relative",
  },
  gutters: {
    paddingHorizontal: 54,
  },
  arrow: {
    alignItems: "center",
    backgroundColor: "rgba(13,15,20,0.85)",
    borderColor: "rgba(255,255,255,0.14)",
    borderRadius: 20,
    borderWidth: 1,
    height: 40,
    justifyContent: "center",
    position: "absolute",
    top: "50%",
    transform: [{ translateY: -20 }],
    width: 40,
    zIndex: 5,
    ...(Platform.OS === "web"
      ? { boxShadow: "0 4px 16px rgba(0,0,0,0.4)" }
      : null),
  },
  arrowLeft: {
    left: 10,
  },
  arrowRight: {
    right: 10,
  },
});
