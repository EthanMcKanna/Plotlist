import {
  useCallback,
  useDeferredValue,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  Alert,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  useWindowDimensions,
  View,
} from "react-native";
import { FlashList } from "../../components/FlashList";
import { Ionicons } from "@expo/vector-icons";
import { useAction, useAuth, useQuery } from "../../lib/plotlist/react";
import { guardedPush } from "../../lib/navigation";
import { useLocalSearchParams, useRouter } from "expo-router";
import * as Haptics from "expo-haptics";

import { EmptyState } from "../../components/EmptyState";
import { GenreExplorer } from "../../components/GenreExplorer";
import { LinkPressable } from "../../components/LinkPressable";
import { PeopleDiscovery } from "../../components/PeopleDiscovery";
import { RailSkeleton } from "../../components/RailSkeleton";
import { Screen } from "../../components/Screen";
import {
  SearchCommandCenter,
  type SearchMode,
} from "../../components/SearchCommandCenter";
import { SearchDiscoveryRail } from "../../components/SearchDiscoveryRail";
import { SearchResultRow } from "../../components/SearchResultRow";
import { api } from "../../lib/plotlist/api";
import { callAction } from "../../lib/plotlist/rpc";
import { PlotlistApiError } from "../../lib/api/client";
import { notifyError } from "../../lib/dialogs";
import {
  DISCOVER_FETCH_LIMIT,
  SEARCH_DISCOVER_SECTIONS,
  buildSearchDiscoverSections,
  getSearchDiscoverCacheKey,
  getSearchDiscoverFetchPlan,
  getSearchDiscoverSectionsForProviders,
  getDailyDiscoverPage,
  type SearchDiscoverSection,
} from "../../lib/searchDiscover";
import {
  CATALOG_SORT_OPTIONS,
  getCatalogSearchViewState,
  getTrimmedSearchQuery,
  sortCatalogResults,
  type CatalogSortKey,
} from "../../lib/searchExperience";
import type { AccentTheme } from "../../lib/appearance";
import { useAccent } from "../../lib/appearanceStore";
import { normalizeStreamingProviderKeys } from "../../lib/streamingProviders";
import { useSearchResults } from "../../lib/useSearchResults";
import { seedShowPreview } from "../../lib/showPreview";
import { TabMountPlaceholder, useDeferredTabMount } from "../../lib/useDeferredTabMount";
import { useIsDesktopWeb } from "../../lib/webLayout";
import { FACET_DEFS } from "../../lib/plotlist/facets";

const SHOW_QUERY_MIN_LENGTH = 3;
const VIBE_QUERY_MIN_LENGTH = 8;

// Canned prompts that teach what vibe search understands; tapping one runs it.
const VIBE_EXAMPLE_PROMPTS = [
  "cozy mystery in a small town",
  "mind-bending sci-fi that rewards theories",
  "funny but heartfelt, about grief",
  "high-stakes kitchen chaos",
  "slow-burn romance with great chemistry",
  "dark crime saga with a magnetic antihero",
];

// `null` accents are the brand color, resolved from the live theme at render.
const DISCOVER_SKELETONS = [
  { accent: "#F59E0B", kicker: "Discover", title: "Trending Today" },
  { accent: null, kicker: "Discover", title: "Fresh Premieres" },
  { accent: "#F472B6", kicker: "Discover", title: "Hidden Gems" },
];
const DISCOVER_ACCENTS: Record<string, string | null> = {
  airing_today: "#A3E635",
  apple_tv: "#F1F3F7",
  disney_plus: "#60A5FA",
  fresh_premieres: null,
  genre_comedy: "#FDE68A",
  genre_crime: "#FB7185",
  genre_drama: "#C084FC",
  genre_sci_fi: "#22D3EE",
  hidden_gems: "#F472B6",
  hulu: "#22C55E",
  max: "#818CF8",
  netflix: "#F87171",
  prime_video: null,
  top_rated: "#FACC15",
  trending_day: "#F59E0B",
};

let searchDiscoverCache:
  | { key: string; sections: SearchDiscoverSection<any>[] }
  | null = null;

export function getSearchSectionAccent(
  section: Pick<SearchDiscoverSection<any>, "key">,
  accent: AccentTheme,
  index = 0,
) {
  const mapped = DISCOVER_ACCENTS[section.key];
  if (mapped !== undefined) return mapped ?? accent.ramp[400];
  return [accent.ramp[400], "#22C55E", "#F59E0B", "#F472B6"][index % 4];
}

function getVibeShowId(item: any): string | null {
  const showId = item?.show?._id ?? item?.show?.id ?? item?._id;
  return showId ? String(showId) : null;
}

/* ─── Section Header ───────────────────────────────────────────────── */

function SectionLine({
  label,
  count,
  icon,
}: {
  label: string;
  count?: number;
  icon?: keyof typeof Ionicons.glyphMap;
}) {
  return (
    <View className="mb-2 flex-row items-center gap-2">
      <View className="flex-row items-center gap-1.5">
        {icon && <Ionicons name={icon} size={14} color="#8993A6" />}
        <Text className="text-[15px] font-bold text-text-primary">
          {label}
        </Text>
      </View>
      {count !== undefined && count > 0 && (
        <View className="rounded-full bg-dark-elevated px-1.5 py-0.5">
          <Text className="text-[12px] font-semibold text-text-secondary">
            {count}
          </Text>
        </View>
      )}
      <View className="flex-1 h-px bg-dark-border" />
    </View>
  );
}

function SearchLoadingRows() {
  return (
    <View className="py-1">
      {[0, 1, 2].map((item) => (
        <View
          key={item}
          style={styles.resultSkeleton}
          className="flex-row gap-3"
        >
          <View className="h-[78px] w-[52px] rounded-lg bg-dark-elevated" />
          <View className="flex-1 py-1">
            <View className="h-4 w-3/4 rounded bg-dark-elevated" />
            <View className="mt-3 h-3 w-20 rounded bg-dark-elevated" />
            <View className="mt-4 h-3 w-full rounded bg-dark-elevated" />
            <View className="mt-2 h-3 w-2/3 rounded bg-dark-elevated" />
          </View>
        </View>
      ))}
    </View>
  );
}

function SearchDiscoverSkeletons() {
  const accent = useAccent();
  return (
    <View style={styles.discoverSkeletonStack}>
      {DISCOVER_SKELETONS.map((section, index) => (
        <RailSkeleton
          key={section.title}
          index={index + 1}
          kicker={section.kicker}
          title={section.title}
          accent={section.accent ?? accent.ramp[400]}
          variant="poster"
        />
      ))}
    </View>
  );
}

function SearchErrorCard({
  title,
  description,
  onRetry,
}: {
  title: string;
  description: string;
  onRetry: () => void;
}) {
  return (
    <View style={styles.errorCard}>
      <View style={styles.errorIcon}>
        <Ionicons name="refresh" size={18} color="#0D0F14" />
      </View>
      <View className="min-w-0 flex-1">
        <Text className="text-base font-black text-text-primary">{title}</Text>
        <Text className="mt-1 text-sm leading-5 text-text-tertiary">
          {description}
        </Text>
      </View>
      <Pressable
        onPress={onRetry}
        accessibilityRole="button"
        accessibilityLabel={`Retry ${title}`}
        style={styles.retryButton}
        className="active:opacity-75"
      >
        <Text className="text-[13px] font-black text-text-inverse">Retry</Text>
      </Pressable>
    </View>
  );
}

/* ─── Main Screen ──────────────────────────────────────────────────── */

export default function SearchScreen() {
  const tabMounted = useDeferredTabMount();
  if (!tabMounted) {
    return <TabMountPlaceholder />;
  }
  return <SearchScreenContent />;
}

function SearchScreenContent() {
  const router = useRouter();
  const { isAuthenticated } = useAuth();
  const me = useQuery(api.users.me, isAuthenticated ? {} : "skip");
  const hasProfile = Boolean(me?._id);
  const params = useLocalSearchParams();
  const inputRef = useRef<TextInput>(null);
  const compactSort = useWindowDimensions().width < 360;
  const isDesktopWeb = useIsDesktopWeb();
  const accent = useAccent();

  // Web deep-links carry the query in the URL (?q=); start from it so reload,
  // back, and shared links restore the search. Native params never carry q.
  const initialQueryParam =
    Platform.OS === "web" && typeof params.q === "string" ? params.q : "";

  // Resolve deep links before installing a search observer. A people or
  // legacy vibe link must never issue a title search for the same query.
  const modeParam = Array.isArray(params.mode) ? params.mode[0] : params.mode;
  const [mode, setMode] = useState<SearchMode>(
    modeParam === "people" || modeParam === "vibe" ? modeParam : "shows",
  );
  const [query, setQuery] = useState(initialQueryParam);
  const trimmedQuery = getTrimmedSearchQuery(query);
  const [debouncedQuery, setDebouncedQuery] = useState(
    getTrimmedSearchQuery(initialQueryParam),
  );
  const minLength = mode === "vibe" ? VIBE_QUERY_MIN_LENGTH : SHOW_QUERY_MIN_LENGTH;
  const {
    rows: searchRows, query: resultsQuery, busy: searching, error: searchError, retry: retrySearch,
  } = useSearchResults(
    mode === "vibe" ? "vibe" : "shows",
    mode !== "people" && isAuthenticated && trimmedQuery.length >= minLength,
    trimmedQuery,
    debouncedQuery,
  );
  const [isFocused, setIsFocused] = useState(false);
  const [sortKey, setSortKey] = useState<CatalogSortKey>("match");
  const deferredCatalogResults = useDeferredValue(searchRows);
  const sortedCatalogResults = useMemo(
    () => mode === "shows" ? sortCatalogResults(deferredCatalogResults, sortKey) : [],
    [mode, deferredCatalogResults, sortKey],
  );

  const catalogViewState = useMemo(
    () =>
      getCatalogSearchViewState({
        mode,
        query,
        debouncedQuery,
        minLength: SHOW_QUERY_MIN_LENGTH,
        isAuthenticated,
        isSearching: searching,
        resultCount: deferredCatalogResults.length,
        pendingResultCount: searchRows.length,
        resultsQuery: resultsQuery,
        hasError: Boolean(searchError),
      }),
    [
      mode,
      query,
      debouncedQuery,
      isAuthenticated,
      searching,
      deferredCatalogResults.length,
      searchRows.length,
      resultsQuery,
      searchError,
    ],
  );
  const showCatalogPanel =
    catalogViewState.surface !== "hidden" &&
    catalogViewState.surface !== "discover";
  const showDiscover = catalogViewState.surface === "discover";

  // Damper: "No catalog results" only renders once the empty surface has
  // held for a beat. Any transient empty frame (render-ordering races the
  // view-state math can't see) keeps showing the loading skeleton instead
  // of flashing the empty state.
  const isCatalogEmptySurface = catalogViewState.surface === "empty";
  const [showCatalogEmptyState, setShowCatalogEmptyState] = useState(false);
  useEffect(() => {
    if (!isCatalogEmptySurface) {
      setShowCatalogEmptyState(false);
      return;
    }
    const handle = setTimeout(() => setShowCatalogEmptyState(true), 250);
    return () => clearTimeout(handle);
  }, [isCatalogEmptySurface]);

  /* ── URL param sync ────────────────────────────────────────── */

  useEffect(() => {
    if (modeParam === "people") setMode("people");
    else if (modeParam === "vibe") setMode("vibe");
    else if (modeParam === "shows") setMode("shows");
  }, [modeParam]);

  // Web: mirror the search into the URL (?q=&mode=) so reload, back, and
  // shared links restore it. The transient focus param (from Cmd+K / the
  // home top bar) is dropped so it never rides along in copied URLs.
  useEffect(() => {
    if (Platform.OS !== "web") return;
    router.setParams({
      q: debouncedQuery.length > 0 ? debouncedQuery : undefined,
      mode: mode === "shows" ? undefined : mode,
      focus: undefined,
    });
  }, [debouncedQuery, mode, router]);

  // Desktop web: search is keyboard-first, so the field is ready on arrival
  // (native waits for the explicit focus param below).
  const didAutoFocusRef = useRef(false);
  useEffect(() => {
    if (!isDesktopWeb || didAutoFocusRef.current) return;
    didAutoFocusRef.current = true;
    inputRef.current?.focus();
  }, [isDesktopWeb]);

  // Entry points (e.g. the home top bar) pass a fresh `focus` value so the
  // keyboard opens as soon as the screen settles.
  const focusParam = typeof params.focus === "string" ? params.focus : undefined;
  useEffect(() => {
    if (!focusParam) return;
    const handle = setTimeout(() => inputRef.current?.focus(), 350);
    return () => clearTimeout(handle);
  }, [focusParam]);

  /* ── Actions / Mutations ───────────────────────────────────── */

  const ingestFromCatalog = useAction(api.shows.ingestFromCatalog);

  const [discoverSections, setDiscoverSections] = useState<
    SearchDiscoverSection<any>[]
  >([]);
  const [isLoadingDiscover, setIsLoadingDiscover] = useState(false);

  /* ── Effects ───────────────────────────────────────────────── */

  useEffect(() => {
    const handle = setTimeout(() => setDebouncedQuery(trimmedQuery), 250);
    return () => clearTimeout(handle);
  }, [trimmedQuery]);

  /* ── Fetch TMDB discover sections when idle ─────────────────── */

  // Provider rails collapse to the user's streaming services when set.
  const discoverDefinitions = useMemo(
    () =>
      getSearchDiscoverSectionsForProviders(
        SEARCH_DISCOVER_SECTIONS,
        normalizeStreamingProviderKeys(me?.streamingProviders),
      ),
    [me?.streamingProviders],
  );

  useEffect(() => {
    if (!showDiscover) {
      setIsLoadingDiscover(false);
      return;
    }
    const cacheKey = getSearchDiscoverCacheKey(discoverDefinitions);
    if (searchDiscoverCache?.key === cacheKey) {
      setDiscoverSections(searchDiscoverCache.sections);
      setIsLoadingDiscover(false);
      return;
    }

    setDiscoverSections([]);
    setIsLoadingDiscover(true);

    const controller = new AbortController();
    const { signal } = controller;
    const resultsByKey: Record<string, any[]> = {};
    const loadSections = async (sections: typeof SEARCH_DISCOVER_SECTIONS) => {
      const plan = sections.map((section) => ({
        category: section.category,
        page: getDailyDiscoverPage(section),
      }));
      try {
        const results = await callAction<Record<string, any[]>>(
          api.shows.getSearchDiscover, { sections: plan }, { signal },
        );
        for (const section of sections) {
          const items = results[section.category];
          if (Array.isArray(items)) resultsByKey[section.key] = items;
        }
      } catch (error) {
        // Only older workers need individual calls. Don't turn a network
        // failure into up to 15 more requests.
        if (signal.aborted || !(error instanceof PlotlistApiError) || error.status !== 501) return [];
        await Promise.all(plan.map(async (request, index) => {
          const items = await callAction(api.shows.getTmdbList, {
            ...request, limit: DISCOVER_FETCH_LIMIT,
          }, { signal }).catch(() => null);
          if (Array.isArray(items)) resultsByKey[sections[index].key] = items;
        }));
      }

      const sectionsToRender = buildSearchDiscoverSections(
        discoverDefinitions,
        resultsByKey,
      );

      if (!signal.aborted && sectionsToRender.length) {
        setDiscoverSections(sectionsToRender);
        setIsLoadingDiscover(false);
      }
      return sectionsToRender;
    };

    const { primary, secondary } = getSearchDiscoverFetchPlan(discoverDefinitions);
    void (async () => {
      let sections = await loadSections(primary);
      if (!signal.aborted && secondary.length) sections = await loadSections(secondary);
      if (signal.aborted) return;
      if (Object.keys(resultsByKey).length === discoverDefinitions.length) {
        searchDiscoverCache = { key: cacheKey, sections };
      }
      setIsLoadingDiscover(false);
    })();

    return () => controller.abort();
  }, [showDiscover, discoverDefinitions]);

  /* ── Handlers ──────────────────────────────────────────────── */

  const handleAddFromCatalog = useCallback(
    async (item: any) => {
      if (!isAuthenticated) {
        // Web Alert is a silent stub; go straight to sign-in there instead.
        if (Platform.OS === "web") {
          guardedPush("/sign-in");
          return;
        }
        Alert.alert(
          "Sign in to add shows",
          "Create an account to add shows and track what you watch.",
          [
            { text: "Cancel", style: "cancel" },
            { text: "Sign in", onPress: () => guardedPush("/sign-in") },
          ],
        );
        return;
      }
      try {
        Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
        const showId = await ingestFromCatalog({
          externalSource: item.externalSource,
          externalId: item.externalId,
          title: item.title,
          year: item.year,
          overview: item.overview,
          posterUrl: item.posterUrl,
          backdropUrl: item.backdropUrl,
          genreIds: item.genreIds,
        });
        seedShowPreview(showId, item);
        guardedPush(`/show/${showId}`);
      } catch (error) {
        notifyError("Could not add show", String(error));
      }
    },
    [ingestFromCatalog, isAuthenticated],
  );

  // Vibe results are always local shows (they came from our vector index),
  // so rows link straight to the show — no ingest. This seeds the show query
  // so the detail hero paints immediately; LinkPressable owns the navigation.
  const seedVibeResult = useCallback((item: any) => {
    const show = item?.show;
    const showId = getVibeShowId(item);
    if (!showId) return;
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    if (show) seedShowPreview(showId, show);
  }, []);

  const handleVibePrompt = useCallback((prompt: string) => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    setQuery(prompt);
    setDebouncedQuery(prompt);
  }, []);

  const handleClear = useCallback(() => {
    setQuery("");
    setDebouncedQuery("");
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    inputRef.current?.focus();
  }, []);

  const handleRetryCatalogSearch = useCallback(() => {
    retrySearch();
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
  }, [retrySearch]);

  /* ── List renderers ────────────────────────────────────────── */

  const listContentStyle = useMemo(() => ({ paddingVertical: 12 }), []);

  const renderCatalogItem = useCallback(
    ({ item }: { item: any }) => (
      <View>
        <SearchResultRow
          title={item.title}
          year={item.year}
          overview={item.overview}
          posterUrl={item.posterUrl}
          actionLabel={item.matchLabel ?? "Add to Plotlist"}
          href={item.showId ? `/show/${item.showId}` : undefined}
          onPress={() => {
            if (!item.showId) return void handleAddFromCatalog(item);
            Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
            seedShowPreview(item.showId, item);
          }}
        />
      </View>
    ),
    [handleAddFromCatalog],
  );

  /* ── JSX ───────────────────────────────────────────────────── */

  return (
    <Screen
      scroll
      hasTabBar
      keyboardShouldPersistTaps="always"
      webMaxWidth={960}
    >
      {/* 100 clears the floating tab bar; desktop web has no tab bar. */}
      <View style={{ paddingBottom: isDesktopWeb ? 24 : 100 }}>
        <View className="px-6 pt-2">
          <SearchCommandCenter
            mode={mode}
            query={query}
            inputRef={inputRef}
            isFocused={isFocused}
            isBusy={catalogViewState.isBusy || searching}
            onModeChange={(nextMode) => {
              setMode(nextMode);
              setQuery("");
              setDebouncedQuery("");
              // Vibe search is input-first, so bring the keyboard up with the
              // scope token. People mode leads with browsable suggestions —
              // leave the keyboard down there.
              if (nextMode === "vibe") {
                setTimeout(() => inputRef.current?.focus(), 60);
              }
            }}
            onQueryChange={setQuery}
            onFocus={() => setIsFocused(true)}
            onBlur={() => setIsFocused(false)}
            onClear={handleClear}
          />

        </View>

        {/* ── Shows: Discover ──────────────────────────────────── */}
        {showDiscover && (
          <View>
            <GenreExplorer />
            {isLoadingDiscover ? (
              <SearchDiscoverSkeletons />
            ) : discoverSections.length > 0 ? (
              discoverSections.map((section, sectionIndex) => (
                <SearchDiscoveryRail
                  key={section.key}
                  index={sectionIndex + 1}
                  section={section}
                  accent={getSearchSectionAccent(section, accent, sectionIndex)}
                  actionLabel={section.logoUrl ? "All" : undefined}
                  onAction={
                    section.logoUrl
                      ? () => {
                          Haptics.impactAsync(
                            Haptics.ImpactFeedbackStyle.Light,
                          );
                          guardedPush(`/provider/${section.key}`);
                        }
                      : undefined
                  }
                  onPressItem={handleAddFromCatalog}
                />
              ))
            ) : (
              <View className="px-6">
                <EmptyState
                  icon="search-outline"
                  title="Discover something new"
                  description="Start typing to search your library or the full catalog."
                />
              </View>
            )}
          </View>
        )}

        {/* ── Shows: Search results ───────────────────────────── */}
        {showCatalogPanel && (
          <View className="mt-4 px-6">
            <SectionLine
              label="Results"
              count={
                catalogViewState.surface === "results" &&
                sortedCatalogResults.length > 0
                  ? sortedCatalogResults.length
                  : undefined
              }
            />

            {catalogViewState.surface === "results" && (
              <View
                className="mb-2 flex-row flex-wrap"
                style={{ gap: compactSort ? 4 : 8 }}
              >
                {CATALOG_SORT_OPTIONS.map((option) => {
                  const isActive = option.key === sortKey;
                  return (
                    <Pressable
                      key={option.key}
                      onPress={() => {
                        if (!isActive) {
                          Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                          setSortKey(option.key);
                        }
                      }}
                      accessibilityRole="button"
                      accessibilityState={{ selected: isActive }}
                      className={`min-h-[44px] min-w-[44px] items-center justify-center rounded-full border py-2 active:opacity-75 web:transition-colors ${
                        compactSort ? "grow px-1.5" : "px-3"
                      } ${
                        isActive
                          ? "border-brand-400/50 bg-brand-500/15"
                          : "border-dark-border bg-dark-card hover:bg-dark-hover"
                      }`}
                    >
                      <Text
                        className="text-xs font-semibold"
                        style={{ color: isActive ? accent.ramp[400] : "#9BA1B0" }}
                      >
                        {option.label}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            )}

            {catalogViewState.surface === "results" &&
              Boolean(searchError) && (
                <View className="mb-3">
                  <SearchErrorCard
                    title="Couldn't refresh results"
                    description="Showing your last results. Retry keeps your query in place."
                    onRetry={handleRetryCatalogSearch}
                  />
                </View>
              )}

            {catalogViewState.surface === "sign-in" ? (
              <EmptyState
                icon="search-outline"
                title="Sign in to search the catalog"
                description="Create an account to search every TV series."
              />
            ) : catalogViewState.surface === "loading" ? (
              <SearchLoadingRows />
            ) : catalogViewState.surface === "error" ? (
              <SearchErrorCard
                title="Catalog search stalled"
                description={
                  searchError?.message ??
                  "The search service did not return a clean response. Retry keeps your query in place."
                }
                onRetry={handleRetryCatalogSearch}
              />
            ) : catalogViewState.surface === "results" ? (
              <View style={{ opacity: catalogViewState.isShowingPreviousResults ? 0.6 : 1 }}>
                <FlashList
                  data={sortedCatalogResults}
                  renderItem={renderCatalogItem}
                  keyExtractor={(item: any) =>
                    `${item.externalSource ?? "catalog"}:${item.externalId}`
                  }
                  estimatedItemSize={132}
                  contentContainerStyle={listContentStyle}
                  keyboardShouldPersistTaps="always"
                  scrollEnabled={false}
                />
              </View>
            ) : showCatalogEmptyState ? (
              <EmptyState
                icon="search-outline"
                title="No matching titles"
                description="Try a shorter title, or use the description to find similar shows."
                action={{
                  href: { pathname: "/ask", params: { q: trimmedQuery.slice(0, 400) } },
                  label: "Try in Ask Plotlist",
                }}
              />
            ) : (
              <SearchLoadingRows />
            )}
          </View>
        )}

        {/* ── Vibe search ────────────────────────────────────── */}
        {mode === "vibe" && (
          <View className="mt-4 px-6">
            {!isAuthenticated ? (
              <EmptyState
                icon="search-outline"
                title="Sign in to search by vibe"
                description="Describe a mood or premise and we'll find shows that match."
              />
            ) : trimmedQuery.length < VIBE_QUERY_MIN_LENGTH ? (
              <View>
                <SectionLine label="Try a vibe" icon="sparkles-outline" />
                <View style={styles.promptCard}>
                  {VIBE_EXAMPLE_PROMPTS.map((prompt, promptIndex) => (
                    <Pressable
                      key={prompt}
                      onPress={() => handleVibePrompt(prompt)}
                      accessibilityRole="button"
                      accessibilityLabel={`Search for ${prompt}`}
                      style={[
                        styles.promptRow,
                        promptIndex > 0 && styles.promptRowDivider,
                      ]}
                      className="active:opacity-70"
                    >
                      <Ionicons
                        name="sparkles-outline"
                        size={14}
                        color={accent.ramp[400]}
                        accessible={false}
                        accessibilityElementsHidden
                        aria-hidden={true}
                        importantForAccessibility="no"
                      />
                      <Text className="min-w-0 flex-1 text-[15px] leading-5 text-text-secondary">
                        “{prompt}”
                      </Text>
                      <Ionicons
                        name="arrow-forward"
                        size={14}
                        color="#8993A6"
                        accessible={false}
                        accessibilityElementsHidden
                        aria-hidden={true}
                        importantForAccessibility="no"
                      />
                    </Pressable>
                  ))}
                </View>

                <LinkPressable
                  href="/explore"
                  onPress={() =>
                    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light)
                  }
                  accessibilityRole="button"
                  accessibilityLabel={`Browse all ${FACET_DEFS.length} categories`}
                  style={styles.browseAllRow}
                  className="active:opacity-70 hover:opacity-90 web:transition-opacity"
                >
                  <View style={styles.browseAllIcon}>
                    <Ionicons
                      name="grid"
                      size={14}
                      color="#F1F3F7"
                      accessible={false}
                      accessibilityElementsHidden
                      aria-hidden={true}
                      importantForAccessibility="no"
                    />
                  </View>
                  <View className="min-w-0 flex-1">
                    <Text className="text-[14px] font-bold text-text-primary">
                      Browse categories
                    </Text>
                    <Text className="text-[12px] text-text-tertiary">
                      {FACET_DEFS.length} moods, genres, and formats
                    </Text>
                  </View>
                  <Ionicons
                    name="chevron-forward"
                    size={16}
                    color="#8993A6"
                    accessible={false}
                    accessibilityElementsHidden
                    aria-hidden={true}
                    importantForAccessibility="no"
                  />
                </LinkPressable>
              </View>
            ) : (
              <View>
                <SectionLine
                  label="Vibe matches"
                  count={
                    searchRows.length > 0 && resultsQuery === debouncedQuery
                      ? searchRows.length
                      : undefined
                  }
                />
                {searchError ? (
                  <SearchErrorCard
                    title="Vibe search stalled"
                    description={searchError.message}
                    onRetry={() => {
                      retrySearch();
                      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                    }}
                  />
                ) : searching && searchRows.length === 0 ? (
                  <SearchLoadingRows />
                ) : searchRows.length > 0 ? (
                  <View style={{ opacity: searching ? 0.6 : 1 }}>
                    <FlashList
                      data={searchRows}
                      renderItem={({ item }: { item: any }) => {
                        const showId = getVibeShowId(item);
                        return (
                          <View>
                            <SearchResultRow
                              title={item.show?.title ?? "Untitled"}
                              year={item.show?.year}
                              overview={item.show?.overview}
                              posterUrl={item.show?.posterUrl}
                              actionLabel="View"
                              href={showId ? `/show/${showId}` : undefined}
                              onPress={() => seedVibeResult(item)}
                            />
                          </View>
                        );
                      }}
                      keyExtractor={(item: any) => String(item._id ?? item.show?._id)}
                      estimatedItemSize={132}
                      contentContainerStyle={listContentStyle}
                      keyboardShouldPersistTaps="always"
                      scrollEnabled={false}
                    />
                  </View>
                ) : resultsQuery === debouncedQuery && !searching ? (
                  <EmptyState
                    icon="search-outline"
                    title="No matches for that vibe"
                    description="Try describing it differently — mood, plot, or era all work."
                  />
                ) : (
                  <SearchLoadingRows />
                )}
              </View>
            )}
          </View>
        )}

        {/* ── People ─────────────────────────────────────────── */}
        {mode === "people" && (
          <PeopleDiscovery query={trimmedQuery} hasProfile={hasProfile} />
        )}
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  discoverSkeletonStack: {
    marginTop: 2,
  },
  errorCard: {
    alignItems: "center",
    backgroundColor: "#161A22",
    borderColor: "rgba(244,114,182,0.28)",
    borderRadius: 8,
    borderWidth: 1,
    flexDirection: "row",
    gap: 12,
    padding: 14,
  },
  errorIcon: {
    alignItems: "center",
    backgroundColor: "#F472B6",
    borderRadius: 8,
    height: 36,
    justifyContent: "center",
    width: 36,
  },
  resultSkeleton: {
    borderBottomColor: "rgba(255,255,255,0.07)",
    borderBottomWidth: StyleSheet.hairlineWidth,
    minHeight: 94,
    overflow: "hidden",
    paddingVertical: 10,
  },
  retryButton: {
    alignItems: "center",
    backgroundColor: "#F1F3F7",
    borderRadius: 8,
    justifyContent: "center",
    minHeight: 44,
    paddingHorizontal: 14,
  },
  browseAllIcon: {
    alignItems: "center",
    backgroundColor: "rgba(255,255,255,0.08)",
    borderRadius: 10,
    height: 32,
    justifyContent: "center",
    width: 32,
  },
  browseAllRow: {
    alignItems: "center",
    backgroundColor: "rgba(255,255,255,0.04)",
    borderColor: "rgba(255,255,255,0.08)",
    borderRadius: 16,
    borderWidth: StyleSheet.hairlineWidth,
    flexDirection: "row",
    gap: 11,
    marginTop: 12,
    minHeight: 56,
    paddingHorizontal: 13,
    paddingVertical: 10,
  },
  promptCard: {
    backgroundColor: "rgba(255,255,255,0.04)",
    borderColor: "rgba(255,255,255,0.08)",
    borderRadius: 16,
    borderWidth: StyleSheet.hairlineWidth,
    overflow: "hidden",
  },
  promptRow: {
    alignItems: "center",
    flexDirection: "row",
    gap: 10,
    minHeight: 48,
    paddingHorizontal: 13,
    paddingVertical: 11,
  },
  promptRowDivider: {
    borderTopColor: "rgba(255,255,255,0.07)",
    borderTopWidth: StyleSheet.hairlineWidth,
  },
});
