import { useRef, useState } from "react";
import { ActivityIndicator, Keyboard, Pressable, ScrollView, Switch, Text, TextInput, View } from "react-native";
import { useLocalSearchParams } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import * as Haptics from "expo-haptics";
import { DiscoveryFilters } from "../components/DiscoveryFilters";
import { EmptyState } from "../components/EmptyState";
import { HorizontalRail } from "../components/HorizontalRail";
import { LinkPressable } from "../components/LinkPressable";
import { PageTitle } from "../components/PageTitle";
import { Poster } from "../components/Poster";
import { ReadingHeader } from "../components/ReadingHeader";
import { Screen } from "../components/Screen";
import { ShimmerBlock } from "../components/ShowDetailSkeleton";
import { useAccent } from "../lib/appearanceStore";
import { ASK_MOOD_CHIPS, ASK_TIME_CHIPS, REFINEMENT_CHIPS, REFINEMENT_CHIP_ORDER,
  type AskChips, type AskConstraints, type AskPick } from "../lib/askPlotlist";
import { notifyError } from "../lib/dialogs";
import { MEMORY_TIME_TOKENS, toggleMemoryTime } from "../lib/memoryTime";
import { guardedPush } from "../lib/navigation";
import { api } from "../lib/plotlist/api";
import { useAction, useActionQuery, useAuth, useMutation, useQuery } from "../lib/plotlist/react";
import { presentProPaywall } from "../lib/purchases";
import { STREAMING_PROVIDER_OPTIONS } from "../lib/streamingProviders";

type Round = {
  picks: AskPick[];
  sessionId: string;
  remaining: number | null;
  constraints?: AskConstraints;
  displayQuery?: string;
};
type Memory = {
  matches: (Pick<AskPick, "showId" | "title" | "year" | "posterUrl"> & {
    watchedLabel: string | null; status: string | null;
  })[];
  windowLabel: string | null;
};

const modes = [{ key: "discover", title: "Find a show" }, { key: "memory", title: "My history" }];
const prompts = [
  "A small-town mystery with a dry sense of humor",
  "A fast thriller I can finish this weekend",
  "A quiet comedy about unlikely friends",
];
const memoryPrompts = [
  "That show with a time loop I watched last winter",
  "The cooking competition I finished last year",
];
const providers = new Map<string, string>(STREAMING_PROVIDER_OPTIONS.map(p => [p.key, p.label]));
const times = [{ key: "any", title: "Any length" }, ...ASK_TIME_CHIPS.map(c => ({
  key: c.id, title: c.id === "quick" ? "Short" : c.id === "full" ? "Full length" : "Completed",
}))];

function Choice({ title, selected, onPress }: { title: string; selected?: boolean; onPress: () => void }) {
  return (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityState={{ selected }}
      className="min-h-[44px] flex-row items-center gap-1 py-2 pr-5 active:opacity-60">
      <Text className={selected ? "text-[16px] font-semibold text-brand-300" : "text-[16px] font-medium text-text-secondary"}>{title}</Text>
      {selected && <Ionicons name="checkmark" size={16} color="#CBD5E1" />}
    </Pressable>
  );
}

function Picks({ result, refine, busy }: { result: Round; refine: (id: string, seed?: string) => void; busy: boolean }) {
  return (
    <View>
      {result.picks.map((pick, i) => {
        const streaming = pick.providerKeys?.map(key => providers.get(key)).filter(Boolean).slice(0, 2).join(" · ");
        const meta = [pick.year, pick.runtime && pick.runtime + " min", pick.genres?.[0]].filter(Boolean).join("  ·  ");
        return (
          <View key={pick.showId} className="border-b border-dark-border/70 px-6 pb-2 pt-5">
            <LinkPressable accessibilityRole="link" href={`/show/${pick.showId}`}
              className="flex-row items-start gap-4 active:opacity-70 hover:opacity-80">
              <Poster uri={pick.posterUrl} width={i === 0 ? 105 : 82} />
              <View className="flex-1 gap-1.5">
                <Text className={i === 0 ? "text-[24px] font-bold tracking-tight text-text-primary" : "text-[19px] font-bold tracking-tight text-text-primary"}>{pick.title}</Text>
                {!!meta && <Text className="text-[13px] font-medium text-text-tertiary">{meta}</Text>}
                <Text className="text-[15px] leading-[21px] text-text-secondary">{pick.reason}</Text>
                {!!streaming && <Text className="text-[13px] font-semibold text-text-primary">{streaming}</Text>}
                {pick.onWatchlist && <Text className="text-[13px] font-medium text-brand-300">On your watchlist</Text>}
              </View>
            </LinkPressable>
            <Pressable accessibilityLabel={"More shows like " + pick.title} accessibilityRole="button"
              disabled={busy} onPress={() => refine("more_like_1", pick.showId)}
              className="min-h-[44px] flex-row items-center gap-1.5 self-end active:opacity-60">
              <Text className="text-[14px] font-semibold text-brand-400">More like this</Text>
            </Pressable>
          </View>
        );
      })}
    </View>
  );
}

function LoadingResults() {
  return <View className="gap-6 px-6 py-6">{[0, 1, 2].map(i => (
    <View key={i} className="flex-row gap-4">
      <ShimmerBlock width={84} height={126} />
      <View className="flex-1 gap-3 pt-2">
        <ShimmerBlock width="70%" height={22} /><ShimmerBlock width="96%" height={14} /><ShimmerBlock width="82%" height={14} />
      </View>
    </View>
  ))}</View>;
}

export default function AskPlotlistScreen() {
  const { q } = useLocalSearchParams<{ q?: string }>();
  const initial = typeof q === "string" ? q.slice(0, 400) : "";
  return <AskSession key={initial} initial={initial} />;
}

function AskSession({ initial }: { initial: string }) {
  const { isAuthenticated, isLoading } = useAuth();
  const accent = useAccent();
  const ask = useAction(api.embeddings.askPlotlist);
  const save = useMutation(api.lists.createFromVibe);
  const quota = useQuery(api.embeddings.getAskStatus, isAuthenticated ? {} : "skip") as { remaining: number | null } | undefined;
  const me = useQuery(api.users.me, isAuthenticated ? {} : "skip");
  const needsServices = me && !me.streamingProviders?.length;
  const [remaining, setRemaining] = useState<number | null>();
  const [mode, setMode] = useState("discover");
  const [description, setDescription] = useState(initial);
  const [chips, setChips] = useState<AskChips>({});
  const [historyText, setHistoryText] = useState("");
  const [historyQuery, setHistoryQuery] = useState<{ text: string; utcOffsetMinutes: number }>();
  const [rounds, setRounds] = useState<Round[]>([]);
  const [submitted, setSubmitted] = useState<string>();
  const [editing, setEditing] = useState(false);
  const [saved, setSaved] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<"ask" | "refine" | "save">();
  const [error, setError] = useState("");
  const lock = useRef(false);
  const scroll = useRef<ScrollView>(null);
  const field = useRef<TextInput>(null);
  const discover = mode === "discover";
  const value = discover ? description : historyText;
  const setValue = discover ? setDescription : setHistoryText;
  const result = rounds[rounds.length - 1];
  const request = JSON.stringify([description.trim(), chips.mood, chips.time, !!chips.onMyServices]);
  const sameRequest = submitted === request;
  const activeMemory = !discover && !!historyQuery && historyQuery.text === historyText.trim() && isAuthenticated;
  const memory = useActionQuery(api.embeddings.searchMemory, activeMemory ? historyQuery : "skip",
    { retry: false, staleTime: 60000, gcTime: 300000 });
  const found = memory.data as Memory | undefined;
  const showing = !editing && (discover ? (sameRequest && !!result) || busy === "ask" : activeMemory);
  const balance = remaining === undefined ? quota?.remaining : remaining;
  const saveKey = JSON.stringify([result?.constraints, result?.picks.map(p => p.showId)]);
  const enabled = discover ? !!(description.trim() || chips.mood || chips.time || chips.onMyServices) : historyText.trim().length >= 2;

  function resetScroll() {
    Keyboard.dismiss();
    scroll.current?.scrollTo({ y: 0, animated: false });
  }
  function edit() {
    setEditing(true);
    setError("");
    resetScroll();
  }
  async function run(refinement?: string, seed?: string) {
    if (lock.current) return;
    resetScroll();
    setError("");
    setEditing(false);
    if (!discover) {
      if (historyQuery?.text === historyText.trim() && memory.isError) void memory.refetch();
      setHistoryQuery({ text: historyText.trim(), utcOffsetMinutes: -new Date().getTimezoneOffset() });
      return;
    }
    if (chips.onMyServices && needsServices) {
      setEditing(true);
      guardedPush("/settings/streaming");
      return;
    }
    if (!refinement && sameRequest && result?.picks.length) return;
    lock.current = true;
    setBusy(refinement ? "refine" : "ask");
    try {
      const exclude = refinement ? [...new Set([...(seed ? [seed] : []),
        ...rounds.slice().reverse().flatMap(r => r.picks.map(p => p.showId))])].slice(0, 24) : [];
      const response = await ask({
        text: description.trim() || undefined, chips, refinement,
        sessionId: refinement ? result?.sessionId : undefined,
        priorConstraints: refinement ? result?.constraints : undefined, excludeShowIds: exclude,
      }) as Round;
      setRemaining(response.remaining);
      if (refinement && !response.picks.length) {
        setError("No closer matches. Your current picks are still here.");
        return;
      }
      setSubmitted(request);
      setRounds(previous => refinement ? [...previous.slice(-7), response] : [response]);
      void Haptics.selectionAsync();
    } catch (e) {
      const code = (e as { code?: string })?.code ?? String(e);
      if (!refinement) setEditing(true);
      if (code.includes("ask_session_expired")) {
        setSubmitted(undefined);
        setEditing(true);
      }
      if (code.includes("ask_quota_exceeded")) {
        setRemaining(0);
        const outcome = await presentProPaywall();
        if (outcome === "purchased" || outcome === "restored") setRemaining(null);
      } else {
        setError(code.includes("ask_session_expired") ? "This session ended. Submit again to start a new one." : "Couldn’t load picks. Try again.");
      }
    } finally {
      lock.current = false;
      setBusy(undefined);
    }
  }
  async function saveList(upgraded = false): Promise<void> {
    if (lock.current || !result?.constraints) return;
    if (saved[saveKey]) return guardedPush(`/list/${saved[saveKey]}`);
    lock.current = true;
    setBusy("save");
    try {
      const query = (result.displayQuery || description).trim();
      const created = await save({
        query: query.length < 2 ? "My picks" : query.slice(0, 300),
        constraints: result.constraints,
        pickIds: result.picks.map(p => p.showId),
      }) as { listId: string };
      setSaved(prev => ({ ...prev, [saveKey]: created.listId }));
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    } catch (e) {
      if (!upgraded && ((e as { code?: string }).code ?? String(e)).includes("pro_required")) {
        const outcome = await presentProPaywall();
        if (outcome === "purchased" || outcome === "restored") {
          lock.current = false;
          return await saveList(true);
        }
      } else notifyError("Couldn’t save this list", "Try again in a moment.");
    } finally {
      lock.current = false;
      setBusy(undefined);
    }
  }
  return (
    <Screen scroll scrollRef={scroll}>
      <PageTitle title="Ask Plotlist" />
      <ReadingHeader title="Ask Plotlist" action={showing && !busy ? (
        <Pressable accessibilityRole="button" onPress={edit} className="min-h-[44px] min-w-[44px] justify-center">
          <Text className="text-right text-[16px] font-semibold text-brand-400">Edit</Text>
        </Pressable>
      ) : null} />
      {!isAuthenticated ? isLoading ? <LoadingResults /> : <EmptyState title="Sign in to ask Plotlist" action={{ href: "/sign-in", label: "Sign in" }} /> : (
        <View className="pb-10">
          <DiscoveryFilters choices={modes} selected={mode} accent={accent.ramp[400]} resetOnReselect={false}
            label="What to search" onChange={next => { if (!busy) { setMode(next); setEditing(false); setError(""); resetScroll(); } }} />
          {!showing ? (
            <View className="px-6">
              <Text accessibilityRole="header" className="mt-8 text-[25px] font-bold tracking-tight text-text-primary">
                {discover ? "What are you in the mood for?" : "What do you remember?"}
              </Text>
              <View className="mb-4 mt-3 border-b border-dark-border pb-2">
                <TextInput ref={field} value={value} onChangeText={setValue} multiline maxLength={discover ? 400 : 300}
                  accessibilityLabel={discover ? "Describe a show" : "Search your viewing history"}
                  placeholder={discover ? "A place, a feeling, a show you loved…" : "A scene, a character, a time of year…"}
                  placeholderTextColor="#8993A6" selectionColor={accent.ramp[400]} textAlignVertical="top"
                  className="max-h-[170px] min-h-[84px] py-2 text-[19px] text-text-primary"
                  returnKeyType="search" submitBehavior="submit" onSubmitEditing={() => { if (enabled) void run(); }} />
                {!!value && <Pressable accessibilityLabel="Clear request" accessibilityRole="button" onPress={() => { setValue(""); field.current?.focus(); }}
                  className="h-11 w-11 items-center justify-center self-end"><Ionicons name="close-circle" size={21} color="#8993A6" /></Pressable>}
              </View>
              {discover ? (
                <>
                  <View className="flex-row flex-wrap">
                    {ASK_MOOD_CHIPS.map(m => <Choice key={m.id} title={m.label} selected={chips.mood === m.id}
                      onPress={() => setChips({ ...chips, mood: chips.mood === m.id ? null : m.id })} />)}
                  </View>
                  <DiscoveryFilters label="Viewing time" resetOnReselect={false} choices={times} selected={chips.time || "any"} inset={0}
                    accent={accent.ramp[400]} onChange={v => setChips({ ...chips, time: ASK_TIME_CHIPS.find(c => c.id === v)?.id ?? null })} />
                  <View className="my-3 min-h-[44px] flex-row items-center gap-4">
                    <Text className="flex-1 text-[15px] font-medium text-text-secondary">Only on my services</Text>
                    {needsServices ? (
                      <LinkPressable href="/settings/streaming" className="min-h-[44px] justify-center">
                        <Text className="text-[15px] font-semibold text-brand-300">Choose services</Text>
                      </LinkPressable>
                    ) : <Switch value={!!chips.onMyServices} accessibilityLabel="Only on my services"
                      onValueChange={onMyServices => setChips({ ...chips, onMyServices })} trackColor={{ true: accent.ramp[500] }} />}
                  </View>
                </>
              ) : (
                <View className="mb-4 flex-row flex-wrap">{MEMORY_TIME_TOKENS.map(token => (
                  <Choice key={token} title={token} selected={value.toLowerCase().includes(token)}
                    onPress={() => setHistoryText(toggleMemoryTime(value, token))} />
                ))}</View>
              )}
              <Pressable disabled={!enabled || !!busy} accessibilityRole="button" onPress={() => void run()}
                className="min-h-[50px] items-center justify-center rounded-full px-5 py-3 active:opacity-75"
                style={{ backgroundColor: enabled ? "#F4F6FA" : "#242934" }}>
                <Text className="text-[16px] font-bold" style={{ color: enabled ? "#0D0F14" : "#9BA1B0" }}>
                  {discover ? "Find my picks" : "Search my history"}
                </Text>
              </Pressable>
              <Text className="mt-3 text-center text-[13px] text-text-tertiary">
                {discover ? (balance == null ? "Refine your picks for 15 minutes." : `${balance} free ${balance === 1 ? "ask" : "asks"} left · 15 minutes to refine`) : "Search your own viewing history for free."}
              </Text>
              {!!error && <Text accessibilityRole="alert" className="mt-3 text-text-secondary">{error}</Text>}
              <Text className="mb-1 mt-8 text-[18px] font-bold text-text-primary">Try an idea</Text>
              {(discover ? prompts : memoryPrompts).map(prompt => (
                <Pressable key={prompt} onPress={() => { setValue(prompt); field.current?.focus(); scroll.current?.scrollTo({ y: 0 }); }}
                  accessibilityRole="button" className="min-h-[50px] flex-row items-center gap-4 border-b border-dark-border/60 py-3 active:opacity-60">
                  <Text className="flex-1 text-[15px] leading-[21px] text-text-secondary">{prompt}</Text>
                  <Ionicons name="arrow-up-outline" size={18} color={accent.ramp[400]} />
                </Pressable>
              ))}
            </View>
          ) : (
            <>
              <Text className="mx-6 mt-5 text-[22px] font-bold tracking-tight text-text-primary">
                {discover ? description.trim() || (sameRequest && result?.displayQuery) || "Tonight’s picks" : historyQuery?.text}
              </Text>
              {discover && result && busy !== "ask" && result.picks.length > 0 && (
                <>
                  <View className="mx-6 flex-row items-center justify-between gap-3">
                    <Text className="flex-1 text-sm text-text-secondary">{busy === "refine" ? "Finding alternatives…" : "Refine your picks"}</Text>
                    {rounds.length > 1 && <Pressable disabled={!!busy} accessibilityRole="button" onPress={() => { setError(""); setRounds(r => r.slice(0, -1)); }}
                      className="min-h-[44px] justify-center"><Text className="font-semibold text-brand-400">Undo</Text></Pressable>}
                    {result.constraints && <Pressable disabled={!!busy} accessibilityRole="button" onPress={() => void saveList()} className="min-h-[44px] justify-center">
                      <Text className="font-semibold text-brand-400">{saved[saveKey] ? "Open list" : busy === "save" ? "Saving…" : "Save as list"}</Text>
                    </Pressable>}
                  </View>
                  <HorizontalRail accessibilityLabel="Refine recommendations" contentContainerStyle={{ paddingHorizontal: 24 }}>
                    {REFINEMENT_CHIP_ORDER.filter(id => id !== "more_like_1").map(id => (
                      <Choice key={id} title={REFINEMENT_CHIPS[id].label} onPress={() => void run(id)} />
                    ))}
                  </HorizontalRail>
                </>
              )}
              {!!error && <Text accessibilityRole="alert" className="mx-6 my-2 text-text-secondary">{error}</Text>}
              {busy === "ask" || (!discover && memory.isLoading) ? <LoadingResults /> : discover && result ? (
                result.picks.length ? <Picks result={result} refine={run} busy={!!busy} /> :
                  <EmptyState title="No matches this time" description="Edit your request or try fewer filters." />
              ) : memory.isError ? (
                <Pressable accessibilityRole="button" onPress={() => memory.refetch()} className="items-center py-6"><Text className="text-brand-400">Try history again</Text></Pressable>
              ) : found?.matches.length ? (
                <View className="mt-3 px-6">
                  {!!found.windowLabel && <Text className="mb-2 text-sm text-text-secondary">{found.windowLabel}</Text>}
                  {found.matches.map(m => (
                    <LinkPressable key={m.showId} href={`/show/${m.showId}`} accessibilityRole="link"
                      className="flex-row items-center gap-4 border-b border-dark-border/60 py-3 active:opacity-60">
                      <Poster uri={m.posterUrl} width={62} />
                      <View className="flex-1 gap-1">
                        <Text className="text-[17px] font-bold text-text-primary">{m.title}</Text>
                        <Text className="text-sm capitalize text-text-secondary">{[m.year, m.watchedLabel, m.status?.replace("_", " ")].filter(Boolean).join(" · ")}</Text>
                      </View>
                    </LinkPressable>
                  ))}
                </View>
              ) : <EmptyState title="No matches in your history" description="Try another detail or remove the time filter." />}
              {busy === "refine" && <ActivityIndicator color={accent.ramp[400]} />}
            </>
          )}
        </View>
      )}
    </Screen>
  );
}
