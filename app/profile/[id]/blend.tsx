import { ReadingHeader } from "../../../components/ReadingHeader";
import { LinkPressable } from "../../../components/LinkPressable";
import { useCallback, useEffect, useRef, useState } from "react";
import { ActivityIndicator, Pressable, ScrollView, Text, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useLocalSearchParams } from "expo-router";
import * as Haptics from "expo-haptics";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { PageTitle } from "../../../components/PageTitle";
import { Poster } from "../../../components/Poster";
import { TasteMatchMeter } from "../../../components/TasteMatchSummary";
import { useAccent } from "../../../lib/appearanceStore";
import { api } from "../../../lib/plotlist/api";
import { useAction, useAuth, useQuery } from "../../../lib/plotlist/react";
import { presentProPaywall } from "../../../lib/purchases";
import { seedShowPreview } from "../../../lib/showPreview";
import { STREAMING_PROVIDER_OPTIONS } from "../../../lib/streamingProviders";
import { useWebPageStyle, WEB_PAGE_MAX_WIDTH } from "../../../lib/webLayout";

// Blend ("For us"): shared picks for you + one friend — where your taste
// vectors overlap, minus everything either of you has watched, leaning into
// the services you both pay for. Server pipeline: blends:getBlend.

type BlendPick = {
  showId: string;
  title: string;
  year: number | null;
  posterUrl: string | null;
  reason: string;
  providerKeys: string[];
  onSharedService: boolean;
  onViewerWatchlist: boolean;
  onPartnerWatchlist: boolean;
};

type BlendResult = {
  sessionId: string;
  remaining: number | null;
  partner: { id: string; name: string; username: string | null; avatarUrl: string | null };
  percent: number;
  duoLine: string | null;
  sharedFacets: Array<{ key: string; title: string; score: number }>;
  sharedProviders: string[];
  picks: BlendPick[];
};

const providerLabelByKey = new Map(
  STREAMING_PROVIDER_OPTIONS.map((option) => [option.key, option.label]),
);

function pressShow(pick: BlendPick) {
  Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
  seedShowPreview(pick.showId, { title: pick.title, year: pick.year, posterUrl: pick.posterUrl });
}

function errorCodeOf(error: unknown) {
  return (error as { code?: string })?.code ?? "";
}

export default function BlendScreen() {
  const accent = useAccent();
  const params = useLocalSearchParams();
  const insets = useSafeAreaInsets();
  const { isAuthenticated } = useAuth();
  const userIdValue = typeof params.id === "string" ? params.id : "";
  const pageStyle = useWebPageStyle(WEB_PAGE_MAX_WIDTH);

  const profile = useQuery(
    api.users.profile,
    isAuthenticated && userIdValue ? { userId: userIdValue } : "skip",
  );
  const getBlend = useAction(api.blends.getBlend);

  const [result, setResult] = useState<BlendResult | null>(null);
  const [phase, setPhase] = useState<"loading" | "ready" | "locked" | "error">("loading");
  const [errorCode, setErrorCode] = useState<string | null>(null);
  const sessionRef = useRef<string | undefined>(undefined);

  const run = useCallback(async () => {
    if (!isAuthenticated || !userIdValue) return;
    setPhase("loading");
    setErrorCode(null);
    try {
      const fetched = (await getBlend({
        userId: userIdValue,
        sessionId: sessionRef.current,
      })) as BlendResult;
      sessionRef.current = fetched.sessionId;
      setResult(fetched);
      setPhase("ready");
    } catch (error) {
      const code = errorCodeOf(error);
      const message = String((error as Error)?.message ?? error);
      if (code === "blend_quota_exceeded" || message.includes("blend_quota_exceeded")) {
        setPhase("locked");
        return;
      }
      setErrorCode(code || message);
      setPhase("error");
    }
  }, [getBlend, isAuthenticated, userIdValue]);

  useEffect(() => {
    void run();
  }, [run]);

  const handleUpgrade = useCallback(async () => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    const outcome = await presentProPaywall();
    if (outcome === "purchased" || outcome === "restored") {
      await run();
    }
  }, [run]);

  const profileUser = (profile as any)?.user;
  const displayName: string =
    result?.partner.name ??
    profileUser?.displayName ??
    profileUser?.name ??
    (profileUser?.username ? `@${profileUser.username}` : "your friend");

  const sharedProviderLabels = (result?.sharedProviders ?? [])
    .map((key) => providerLabelByKey.get(key))
    .filter((label): label is string => Boolean(label));

  const errorBody = (() => {
    if (errorCode?.includes("blend_partner_no_history")) {
      return {
        icon: "hourglass-outline" as const,
        title: `${displayName} isn't blendable yet`,
        detail: `A blend needs both of your watch histories. Tell ${displayName} to log a few shows they love — then come straight back.`,
      };
    }
    if (errorCode?.includes("blend_viewer_no_history")) {
      return {
        icon: "hourglass-outline" as const,
        title: "Your taste profile is still warming up",
        detail: "Log or rate a few shows you love first, so the blend has your side of the story.",
      };
    }
    return {
      icon: "cloud-offline-outline" as const,
      title: "Couldn't build your blend",
      detail: "Something went wrong. Try again in a moment.",
    };
  })();

  return (
    <View className="flex-1 bg-dark-bg">
      <PageTitle title="Blend" />
      {/* Header (band is full-bleed; inner content tracks the page column) */}
      <View className="pb-2" style={{ paddingTop: insets.top + 8 }}>
        <View style={pageStyle}>
          <ReadingHeader
            title="Blend"
            subtitle={displayName ? `You and ${displayName}` : "The two of you"}
          />
        </View>
      </View>

      {phase === "loading" ? (
        <View className="flex-1 items-center justify-center px-8">
          <ActivityIndicator size="large" color={accent.ramp[500]} />
          <Text className="mt-4 text-center text-[15px] font-semibold text-text-primary">
            Blending your tastes…
          </Text>
          <Text className="mt-1 text-center text-[15px] leading-[22px] text-text-tertiary">
            Finding shows neither of you has seen that fit you both.
          </Text>
        </View>
      ) : phase === "locked" ? (
        <View className="flex-1 items-center justify-center px-8">
          <Ionicons name="lock-closed" size={28} color="#6B7280" />
          <Text className="mt-4 text-center text-[18px] font-bold tracking-tight text-text-primary">
            You've used this month's free blends
          </Text>
          <Text className="mt-2 text-center text-[15px] leading-[22px] text-text-tertiary">
            Plotlist Pro includes unlimited blends — one for every friend, roommate, and long-distance
            watch partner.
          </Text>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Upgrade to Plotlist Pro"
            onPress={handleUpgrade}
            className="mt-5 rounded-full px-6 py-3 active:opacity-80"
            style={{ backgroundColor: accent.ramp[500] }}
          >
            <Text className="text-[15px] font-bold text-dark-bg">Upgrade to Pro</Text>
          </Pressable>
        </View>
      ) : phase === "error" ? (
        <View className="flex-1 items-center justify-center px-8">
          <Ionicons name={errorBody.icon} size={28} color="#6B7280" />
          <Text className="mt-4 text-center text-[18px] font-bold tracking-tight text-text-primary">
            {errorBody.title}
          </Text>
          <Text className="mt-2 text-center text-[15px] leading-[22px] text-text-tertiary">
            {errorBody.detail}
          </Text>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Try again"
            onPress={() => void run()}
            className="mt-5 rounded-full border border-dark-border px-6 py-3 active:opacity-80"
          >
            <Text className="text-[14px] font-semibold text-text-primary">Try again</Text>
          </Pressable>
        </View>
      ) : result ? (
        <ScrollView contentContainerStyle={{ paddingBottom: insets.bottom + 48, ...pageStyle }}>
          {/* Hero */}
          <View className="px-6 pt-6">
            <View className="flex-row flex-wrap items-baseline gap-x-3 gap-y-1">
              <Text className="text-[48px] font-extrabold leading-[52px] tracking-tight text-text-primary">
                {result.percent}%
              </Text>
              <Text className="text-lg font-bold text-brand-300">taste overlap</Text>
            </View>
            {result.duoLine ? (
              <Text className="mt-1 text-sm leading-5 text-text-secondary">{result.duoLine}</Text>
            ) : null}
            <View className="mt-4">
              <TasteMatchMeter percent={result.percent} height={5} />
            </View>
            {result.remaining != null ? (
              <Text className="mt-2 text-[13px] leading-[19px] text-text-secondary">
                {result.remaining} free {result.remaining === 1 ? "blend" : "blends"} left this month
              </Text>
            ) : null}
          </View>

          {/* Shared lanes + services */}
          {result.sharedFacets.length > 0 ? (
            <View className="mt-6 px-6">
              <Text className="text-[22px] font-bold tracking-tight text-text-primary">
                Where you two meet
              </Text>
              <View className="mt-2">
                {result.sharedFacets.map((facet) => (
                  <LinkPressable
                    key={facet.key}
                    href={`/facet/${facet.key}`}
                    onPress={() => void Haptics.selectionAsync()}
                    accessibilityLabel={`Browse ${facet.title}`}
                    className="min-h-[48px] flex-row items-center gap-4 border-b border-dark-border/60 py-2 active:opacity-70"
                  >
                    <Text className="flex-1 text-base font-medium text-text-primary">
                      {facet.title}
                    </Text>
                    <Ionicons name="chevron-forward" size={16} color={accent.ramp[300]} />
                  </LinkPressable>
                ))}
              </View>
            </View>
          ) : null}
          {sharedProviderLabels.length > 0 ? (
            <View className="mt-4 px-6 flex-row items-center gap-1.5">
              <Ionicons name="tv-outline" size={13} color="#8A93A6" />
              <Text className="text-[12px] text-text-tertiary">
                You both have {sharedProviderLabels.join(" · ")}
              </Text>
            </View>
          ) : null}

          {/* Picks */}
          <View className="mt-7 px-6">
            <Text className="text-[22px] font-bold tracking-tight text-text-primary">
              For the two of you
            </Text>
            <Text className="mt-1 text-[15px] leading-[22px] text-text-secondary">
              Neither of you has watched these.
            </Text>
            {result.picks.length === 0 ? (
              <Text className="mt-4 text-[14px] leading-6 text-text-secondary">
                Nothing surfaced this time — try again once you've both logged a few more shows.
              </Text>
            ) : (
              <View className="mt-3">
                {result.picks.map((pick) => (
                  <LinkPressable
                    href={`/show/${pick.showId}`}
                    key={pick.showId}
                    onPress={() => pressShow(pick)}
                    accessibilityRole="button"
                    accessibilityLabel={`Open ${pick.title}`}
                    className="flex-row items-center gap-4 border-t border-dark-border/70 py-4 active:opacity-80"
                  >
                    <Poster uri={pick.posterUrl ?? undefined} width={86} alt={pick.title} />
                    <View className="flex-1">
                      <Text
                        className="text-[18px] font-bold tracking-tight text-text-primary"
                        numberOfLines={2}
                      >
                        {pick.title}
                        {pick.year ? (
                          <Text className="text-[13px] font-medium text-text-tertiary">
                            {"  "}
                            {pick.year}
                          </Text>
                        ) : null}
                      </Text>
                      <Text className="mt-1 text-sm leading-[21px] text-text-secondary">
                        {pick.reason}
                      </Text>
                      <View className="mt-2 flex-row flex-wrap gap-1.5">
                        {pick.onViewerWatchlist ? (
                          <BadgeChip icon="bookmark" label="On your watchlist" />
                        ) : null}
                        {pick.onPartnerWatchlist ? (
                          <BadgeChip icon="bookmark-outline" label={`On ${displayName}'s`} />
                        ) : null}
                        {pick.onSharedService
                          ? pick.providerKeys
                              .filter((key) => result.sharedProviders.includes(key))
                              .slice(0, 1)
                              .map((key) => (
                                <BadgeChip
                                  key={key}
                                  icon="play-circle-outline"
                                  label={providerLabelByKey.get(key) ?? key}
                                />
                              ))
                          : null}
                      </View>
                    </View>
                  </LinkPressable>
                ))}
              </View>
            )}
          </View>
        </ScrollView>
      ) : null}
    </View>
  );
}

function BadgeChip({ icon, label }: { icon: any; label: string }) {
  return (
    <View className="flex-row items-center gap-1 pr-2 py-1">
      <Ionicons name={icon} size={11} color="#8A93A6" />
      <Text className="text-[11px] font-semibold text-text-tertiary">{label}</Text>
    </View>
  );
}
