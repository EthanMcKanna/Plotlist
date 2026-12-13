import { useMemo, useRef, useState } from "react";
import { Modal, Pressable, ScrollView, Text, View, useWindowDimensions } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useAccent } from "../lib/appearanceStore";
import { formatEpisodeCode, recapRange, type CatchupStopPoint } from "../lib/catchup";
import { api } from "../lib/plotlist/api";
import { useQuery, useQueryState } from "../lib/plotlist/react";
import { fetchCatchupBrief, type CatchupEpisodeRef, type CatchupResult } from "../lib/plotlist/catchup";
import { presentProPaywall } from "../lib/purchases";
import { useIsDesktopWeb, useWebSheetStyle } from "../lib/webLayout";
import { DiscoveryFilters } from "./DiscoveryFilters";
import { Poster } from "./Poster";
import { ShimmerBlock } from "./ShowDetailSkeleton";

type Props = {
  visible: boolean;
  onClose: () => void;
  showId: string;
  showTitle: string;
  posterUrl?: string | null;
  seasons?: { season_number: number; episode_count?: number }[];
  onResume: (episode: CatchupEpisodeRef) => void;
};

function code(ref: CatchupStopPoint) {
  return formatEpisodeCode(ref.seasonNumber, ref.episodeNumber);
}

export function CatchUpSheet(props: Props) {
  return props.visible ? <Reader key={props.showId} {...props} /> : null;
}

function Reader({ showId, showTitle, onClose, onResume, posterUrl, seasons }: Props) {
  const desktop = useIsDesktopWeb();
  const width = useWebSheetStyle(610);
  const { height } = useWindowDimensions();
  const accent = useAccent();
  const insets = useSafeAreaInsets();
  const scroll = useRef<ScrollView>(null);
  const busy = useRef(false);
  const query = useQueryState(api.episodeProgress.getProgressForShow, { showId });
  const quota = useQuery(api.catchup.getStatus, {}) as { remaining: number | null } | undefined;
  const { stops, through } = useMemo(() => recapRange(query.data ?? [],
    new Map(seasons?.map(s => [s.season_number, s.episode_count ?? 0]))), [query.data, seasons]);
  const seasonChoices = useMemo(() => {
    const latest = new Map<number, number>();
    stops.forEach((stop, i) => latest.set(stop.seasonNumber, i));
    return Array.from(latest, ([season, index]) => ({ key: String(season), title: "S" + season, index })).reverse();
  }, [stops]);
  const [selected, setSelected] = useState<string>();
  const [result, setResult] = useState<CatchupResult>();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [chapter, setChapter] = useState("last");
  const [balance, setBalance] = useState<number | null>();
  const remaining = balance === undefined ? quota?.remaining : balance;
  const selectedIndex = selected ? stops.findIndex(s => code(s) === selected) : -1;
  const index = selectedIndex >= 0 ? selectedIndex : through >= 0 ? through : stops.length - 1;
  const stop = stops[index];
  const current = result && stop && code(result.stop) === code(stop) ? result : undefined;
  const brief = current?.brief;
  const sections = [
    ...(brief?.lastTime ? [{ key: "last", title: "Last time" }] : []),
    ...(brief?.storySoFar.length ? [{ key: "story", title: "Story so far" }] : []),
    ...(brief?.keyPlayers.length ? [{ key: "people", title: "People" }] : []),
    ...(brief?.openThreads?.length ? [{ key: "threads", title: "Open questions" }] : []),
  ];

  async function read(upgraded = false) {
    if (busy.current || !stop) return;
    busy.current = true;
    setError("");
    setLoading(true);
    try {
      const data = await fetchCatchupBrief(showId, stop);
      if (data.showId !== showId || code(data.stop) !== code(stop)) throw new Error("Progress changed");
      setResult(data);
      setChapter(data.brief.lastTime ? "last" : "story");
      setBalance(data.remaining);
      scroll.current?.scrollTo({ y: 0, animated: false });
    } catch (e) {
      const message = (e as { code?: string }).code ?? String(e);
      if (message.includes("catchup_quota_exceeded") && !upgraded) {
        setBalance(0);
        const outcome = await presentProPaywall();
        if (outcome === "purchased" || outcome === "restored") {
          busy.current = false;
          return await read(true);
        }
      } else if (message.includes("catchup_not_watched")) {
        void query.refetch();
        setError("Your progress changed. Choose a watched episode.");
      } else setError("Couldn’t prepare this recap. Try again in a moment.");
    } finally {
      setLoading(false);
      busy.current = false;
    }
  }
  function choose(next: number) {
    setSelected(code(stops[next]));
    setError("");
  }
  const content = (
    <View className="flex-1 bg-dark-bg" style={{ backgroundColor: "#0D0F14" }}>
      <View className="flex-row items-center justify-between px-5 py-3">
        <Text accessibilityRole="header" className="text-[22px] font-bold tracking-tight text-text-primary">Recap</Text>
        <Pressable accessibilityRole="button" accessibilityLabel="Close recap" onPress={onClose} className="h-11 w-11 items-center justify-center">
          <Ionicons name="close" size={24} color="#F1F3F7" />
        </Pressable>
      </View>
      <ScrollView ref={scroll} contentContainerStyle={{ paddingBottom: insets.bottom + 28 }}>
        <View className="mb-4 flex-row items-center gap-4 px-6">
          {posterUrl && <Poster width={64} uri={posterUrl} />}
          <View className="flex-1">
            <Text className="text-[23px] font-bold tracking-tight text-text-primary">{showTitle}</Text>
            {current && <Text className="mt-1 text-sm font-medium text-brand-300">Through {code(current.stop)}</Text>}
            {!!current?.stop.name && <Text className="mt-1 text-sm text-text-secondary">{current.stop.name}</Text>}
          </View>
        </View>
        {query.isLoading || loading ? (
          <View className="gap-4 px-6 py-4">
            <Text accessibilityLiveRegion="polite" className="text-[16px] font-semibold text-text-secondary">{loading && stop ? "Recapping through " + code(stop) + "…" : "Checking your progress…"}</Text>
            {["95%", "98%", "78%", "86%"].map(w => <ShimmerBlock key={w} width={w as `${number}%`} height={16} />)}
          </View>
        ) : query.isError && !query.data ? (
          <Pressable accessibilityRole="button" onPress={() => query.refetch()} className="px-6 py-4"><Text className="text-brand-400">Retry loading progress</Text></Pressable>
        ) : !stop ? <Text className="px-6 text-[16px] text-text-secondary">Mark an episode watched to unlock its recap.</Text> :
          !current || !brief ? (
            <View className="px-6">
              <Text className="mt-4 text-[18px] font-bold text-text-primary">Where did you leave off?</Text>
              <Text className="mt-1 text-[15px] leading-[22px] text-text-secondary">Choose the last episode to include. Only episodes you’ve marked watched are selectable.</Text>
              {seasonChoices.length > 1 && (
                <View className="mt-3">
                  <DiscoveryFilters choices={seasonChoices} selected={String(stop.seasonNumber)}
                    label="Jump to a watched season" resetOnReselect={false} inset={0} accent={accent.ramp[400]}
                    onChange={key => {
                      const season = seasonChoices.find(s => s.key === key);
                      if (season) choose(season.index);
                    }} />
                </View>
              )}
              <View className="mb-5 mt-3 flex-row items-center justify-between gap-2 border-y border-dark-border py-3">
                {([-1, 0, 1] as const).map(step => step === 0 ? (
                  <Text key={0} accessibilityLiveRegion="polite" className="flex-1 text-center text-[26px] font-bold tabular-nums text-text-primary">{code(stop)}</Text>
                ) : (
                  <Pressable key={step} disabled={!stops[index + step]} accessibilityRole="button"
                    accessibilityLabel={step < 0 ? "Earlier watched episode" : "Later watched episode"}
                    className="h-11 w-11 items-center justify-center active:opacity-60" onPress={() => choose(index + step)}>
                    <Ionicons name={step < 0 ? "chevron-back" : "chevron-forward"} size={23} color={stops[index + step] ? accent.ramp[400] : "#474C59"} />
                  </Pressable>
                ))}
              </View>
              {index > through && <Text className="mb-3 text-[15px] leading-[22px] text-amber-300">There are gaps in your progress. This recap may reveal earlier episodes you skipped.</Text>}
              {index !== stops.length - 1 && <Pressable accessibilityRole="button" onPress={() => choose(stops.length - 1)} className="mb-4 min-h-[44px] justify-center">
                <Text className="text-[15px] font-semibold text-brand-400">Use latest mark · {code(stops[stops.length - 1])}</Text>
              </Pressable>}
              <Pressable accessibilityRole="button" onPress={() => void read()} className="min-h-[50px] items-center justify-center rounded-full bg-white px-5 py-3 active:opacity-70">
                <Text className="text-center text-[16px] font-bold text-[#0D0F14]">Recap through {code(stop)}</Text>
              </Pressable>
              {remaining != null && <Text className="mt-3 text-center text-[13px] text-text-tertiary">{remaining} free {remaining === 1 ? "recap" : "recaps"} left · Revisit for 15 minutes</Text>}
              {!!error && <Text accessibilityRole="alert" className="mt-4 text-text-secondary">{error}</Text>}
            </View>
          ) : (
            <>
              <DiscoveryFilters choices={sections} label="Recap sections" selected={chapter} onChange={setChapter} resetOnReselect={false} accent={accent.ramp[400]} />
              <View className="gap-5 px-6 pt-4">
                {current.source === "synopsis" && <Text className="text-sm text-text-secondary">Episode synopsis · No recap used</Text>}
                {chapter === "last" && <Text selectable className="text-[18px] leading-[28px] text-text-primary">{brief.lastTime}</Text>}
                {chapter === "story" && brief.storySoFar.map((part, i) => (
                  <View key={i} className="gap-1.5">
                    <Text className="text-[19px] font-bold text-text-primary">{part.title}</Text>
                    <Text selectable className="text-[16px] leading-[25px] text-text-secondary">{part.body}</Text>
                  </View>
                ))}
                {chapter === "people" && brief.keyPlayers.map((player, i) => (
                  <View key={i} className="gap-1">
                    <Text className="text-[17px] font-bold text-text-primary">{player.name}</Text>
                    <Text className="text-[16px] leading-[23px] text-text-secondary">{player.note}</Text>
                  </View>
                ))}
                {chapter === "threads" && brief.openThreads?.map((thread, i) => (
                  <View key={i} className="flex-row gap-3"><Text className="text-[17px] font-semibold text-brand-400">{i + 1}</Text>
                    <Text className="flex-1 text-[17px] leading-6 text-text-primary">{thread}</Text></View>
                ))}
                <Text className="text-[13px] leading-[19px] text-text-tertiary">{current.source === "synopsis" ? "From the episode guide." : "Generated from episode summaries. Some details may be inaccurate."}</Text>
                {current.nextEpisode && <Pressable accessibilityRole="button" onPress={() => { onClose(); onResume(current.nextEpisode!); }}
                  className="min-h-[48px] items-center justify-center rounded-full bg-white px-4 py-3 active:opacity-70">
                  <Text className="text-[16px] font-semibold text-[#0D0F14]">Open {code(current.nextEpisode)}</Text>
                </Pressable>}
                <Pressable accessibilityRole="button" onPress={() => { setResult(undefined); scroll.current?.scrollTo({ y: 0, animated: false }); }} className="min-h-[44px] items-center justify-center">
                  <Text className="text-[15px] font-semibold text-brand-400">Change episode</Text>
                </Pressable>
              </View>
            </>
          )}
      </ScrollView>
    </View>
  );
  return (
    <Modal visible transparent={desktop} animationType={desktop ? "fade" : "slide"}
      presentationStyle={desktop ? "overFullScreen" : "pageSheet"} onRequestClose={onClose}>
      {desktop ? (
        <View className="flex-1 justify-center bg-black/60 px-6">
          <Pressable accessible={false} className="absolute inset-0" onPress={onClose} />
          <View style={[width, { height: Math.min(700, height - 48), borderRadius: 24, overflow: "hidden" }]}>{content}</View>
        </View>
      ) : content}
    </Modal>
  );
}
