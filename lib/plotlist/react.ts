import { useCallback, useMemo, useState } from "react";
import {
  hashKey,
  keepPreviousData,
  useMutation as useTanstackMutation,
  useQueries as useTanstackQueries,
  useQuery as useTanstackQuery,
  type QueryFilters,
  type UseQueryResult,
} from "@tanstack/react-query";

import { getFunctionName } from "./api";
import { cachedQueryArgs, normalizeQueryArgs } from "./cachedQueryArgs";
import { callAction, callMutation, callQuery } from "./rpc";
import { useAuth as useWrappedAuth } from "./auth";
import { getViewerGeneration } from "../api/session";
import { queryClient } from "../queryClient";
import type { PaginatedResult, PlotlistFunctionReference } from "./types";

type ArgsOrSkip = [] | [Record<string, any> | "skip"];

// Stable empty page so loading/skipped paginated queries don't hand a fresh
// [] to every consumer on every render (which poisons downstream useMemos).
const EMPTY_PAGE: any[] = [];
export type LocalStore = {
  getQuery: <Query extends PlotlistFunctionReference<"query">>(
    query: Query,
    args?: Record<string, any>,
  ) => any;
  setQuery: <Query extends PlotlistFunctionReference<"query">>(
    query: Query,
    args: Record<string, any> | undefined,
    data: any,
  ) => void;
  setPaginatedQuery: <Query extends PlotlistFunctionReference<"query">>(
    query: Query,
    args: Record<string, any>,
    updater: (current: PaginatedResult | undefined) => PaginatedResult | undefined,
  ) => void;
  // Patch every cached copy of one query whatever its args (the same query
  // is mounted with several arg shapes: timezone-scoped rails, status
  // filters). The updater sees each copy's args; returning undefined leaves
  // that copy untouched.
  patchQueriesByName: <Query extends PlotlistFunctionReference<"query">>(
    query: Query,
    updater: (current: any, args: Record<string, any> | undefined) => any,
  ) => void;
};
type MutationFn = ((args?: any) => Promise<any>) & {
  withOptimisticUpdate: (handler?: (localStore: LocalStore, args: any) => unknown) => MutationFn;
};

function queryKeyFor<Query extends PlotlistFunctionReference<"query">>(
  query: Query,
  args?: Record<string, any>,
) {
  return ["plotlist-rpc", "query", getFunctionName(query as any), normalizeQueryArgs(args)] as const;
}

// Which query domains a mutation domain can change. Mutations used to
// invalidate the entire ["plotlist-rpc"] cache, so one episode checkbox
// refetched every mounted query on every screen (~15-20 RPCs per tap).
// `null` keeps the old full-cache behavior; unknown domains also fall back
// to it so a new mutation can never silently under-invalidate.
//
// Entries are query namespaces or exact names; a `-ns:fn` entry carves one query out of a
// listed namespace. Those carve-outs are the surfaces a mutation already
// patches optimistically and that must not re-rank under the user's finger
// (people discovery on a follow, review lists on a like).
//
// `feed` rides on the mutations whose server handlers fan out to feed_items
// on the response path (reviews, watch logs, lists, follows). Episode
// progress is deliberately left out: its fan-out is deferred past the
// response, so a refetch right after a mark would not see the row anyway,
// and marks are far too chatty to refetch the feed for.
// Catalog documents, season details and ratings are independent of the
// viewer's progress. People discovery can refresh on its own stale interval.
const TRACKING_READS = [
  "episodeProgress", "watchStates", "watchLogs", "watchStats", "users",
  "-users:getShowsById", "-users:search", "-users:suggested", "releaseCalendar", "catchup", "embeddings:searchMemory",
];

const MUTATION_INVALIDATION_DOMAINS: Record<string, readonly string[] | null> = {
  episodeProgress: TRACKING_READS,
  watchStates: TRACKING_READS,
  watchLogs: [...TRACKING_READS, "feed"],
  reviews: ["reviews", "watchStats", "watchLogs:listActivityForUser", "users", "-users:getShowsById", "-users:search", "-users:suggested", "likes", "feed"],
  // Like counts on review payloads and comment threads are patched in place
  // (lib/likeCountPatch.ts, lib/comments.ts); refetching those lists here
  // only re-sorted them under the finger.
  likes: ["likes"],
  comments: ["comments", "reviews", "lists"],
  lists: ["lists", "listItems", "users", "feed"],
  listItems: ["listItems", "lists"],
  follows: [
    "follows",
    "followRequests",
    "users",
    "-users:search",
    "-users:suggested",
    "feed",
    "contacts",
    "-contacts:getMatches",
    "-contacts:getInviteCandidates",
    "-contacts:searchInviteCandidates",
  ],
  followRequests: ["followRequests", "follows", "users", "feed"],
  users: ["users", "follows", "followRequests", "contacts"],
  notifications: ["notifications"],
  contacts: ["contacts", "users"],
  releaseCalendar: ["releaseCalendar"],
  storage: ["storage", "users"],
  shows: ["shows"],
  phone: ["phone", "users"],
  embeddings: ["embeddings", "users"],
  reports: ["reports"],
  catchup: ["catchup"],
  blends: ["blends"],
  people: ["people"],
  // Blocking changes visibility everywhere authored content or people are
  // listed (both directions, and unblock restores it all), so the list is
  // broad — but explicit, so a settings toggle no longer refetches the
  // whole home screen.
  blocks: [
    "blocks",
    "users",
    "follows",
    "followRequests",
    "feed",
    "reviews",
    "comments",
    "likes",
    "lists",
    "listItems",
    "notifications",
    "contacts",
    "people",
    "watchLogs",
  ],
  // Trakt imports change library state everywhere.
  traktImport: null,
};

// Per-mutation overrides, checked before the domain map.
const MUTATION_INVALIDATION_OVERRIDES: Record<string, readonly string[]> = {
  // AuthGate's launch heartbeat: with no args it only stamps lastSeenAt, yet
  // the users domain refetched users:me (library-count aggregation),
  // suggestions, contacts and follows moments after they first loaded.
  "users:ensureProfile": [],
  // Edits and deletions only touch the diary and its feed item. Neither
  // changes the canonical progress table used by watch insights.
  "watchLogs:updateLog": ["watchLogs", "feed", "users", "-users:getShowsById", "embeddings:searchMemory"],
  "watchLogs:deleteLog": ["watchLogs", "feed", "users", "-users:getShowsById", "embeddings:searchMemory"],
};

function tracksProgress(name: string) {
  return name.startsWith("episodeProgress:") || name.startsWith("watchStates:") ||
    name === "watchLogs:logWatch";
}

function invalidationFilterForMutation(name: string, showId?: string): QueryFilters {
  const affected =
    MUTATION_INVALIDATION_OVERRIDES[name] ??
    MUTATION_INVALIDATION_DOMAINS[name.split(":")[0] ?? ""];
  if (affected == null) {
    return { queryKey: ["plotlist-rpc"] as const };
  }
  const scoped = showId && (tracksProgress(name) || name.startsWith("reviews:"));
  const changesAudience = /^(follows|followRequests|blocks):/.test(name);
  const affectedSet = new Set(affected.filter((entry) => !entry.startsWith("-")));
  const excludedSet = new Set(
    affected.filter((entry) => entry.startsWith("-")).map((entry) => entry.slice(1)),
  );
  return {
    predicate: (query: { queryKey: readonly unknown[] }) => {
      const key = query.queryKey;
      if (key[0] !== "plotlist-rpc") return false;
      const fnName = key[2];
      if (typeof fnName !== "string" || excludedSet.has(fnName)) return false;
      if (changesAudience && fnName === "shows:getEpisodeFriendWatchers") return true;
      if (!affectedSet.has(fnName) && !affectedSet.has(fnName.split(":")[0] ?? "")) return false;
      // Shared rails, counts and paginated lists have no showId, so they
      // always refresh. Only skip detail entries pinned to another show.
      const args = key[3] as { showId?: string } | undefined;
      return !scoped || !args?.showId || args.showId === showId;
    },
  };
}

// The RPC write queue is serial. Refetching after the first of several
// rapid taps would put intermediate server data over newer optimistic
// patches. Reconcile the union once the last related write settles, even
// when the last request fails and rolls back.
let trackingWrites = 0;
const pendingTrackingReads = new Map<string, QueryFilters>();
function finishTrackingWrite() {
  if (--trackingWrites > 0) return;
  const filters = Array.from(pendingTrackingReads.values());
  pendingTrackingReads.clear();
  if (filters.length === 0) return;
  void queryClient.invalidateQueries({
    predicate: (query) => filters.some((filter) => filter.predicate?.(query)),
    refetchType: "active",
  });
}

function paginatedQueryMatches(
  key: readonly unknown[],
  name: string,
  args: Record<string, any>,
) {
  if (key[0] !== "plotlist-rpc" || key[1] !== "paginated" || key[2] !== name) {
    return false;
  }
  const queryArgs = key[3];
  if (!queryArgs || typeof queryArgs !== "object") {
    return false;
  }
  return Object.entries(args).every(([argKey, argValue]) => {
    return (queryArgs as Record<string, any>)[argKey] === argValue;
  });
}

function createLocalStore() {
  const rollback = new Map<string, { key: readonly unknown[]; data: unknown }>();

  const remember = (key: readonly unknown[]) => {
    const serialized = JSON.stringify(key);
    if (!rollback.has(serialized)) {
      rollback.set(serialized, { key, data: queryClient.getQueryData(key as any) });
    }
  };

  const localStore: LocalStore = {
    getQuery: (query, args) => queryClient.getQueryData(queryKeyFor(query, args)),
    setQuery: (query, args, data) => {
      const key = queryKeyFor(query, args);
      remember(key);
      queryClient.setQueryData(key, data);
    },
    setPaginatedQuery: (query, args, updater) => {
      const name = getFunctionName(query as any);
      const queries = queryClient.getQueryCache().findAll({
        queryKey: ["plotlist-rpc", "paginated", name],
      });
      for (const queryRecord of queries) {
        if (!paginatedQueryMatches(queryRecord.queryKey, name, args)) {
          continue;
        }
        remember(queryRecord.queryKey);
        queryClient.setQueryData(queryRecord.queryKey, (current: PaginatedResult | undefined) =>
          updater(current),
        );
      }
    },
    patchQueriesByName: (query, updater) => {
      for (const args of cachedQueryArgs(query)) {
        const key = queryKeyFor(query, args);
        const current = queryClient.getQueryData(key as any);
        if (current === undefined) continue;
        const next = updater(current, args);
        if (next === undefined || next === current) continue;
        remember(key);
        queryClient.setQueryData(key, next);
      }
    },
  };

  return {
    localStore,
    rollback: () => {
      for (const snapshot of rollback.values()) {
        queryClient.setQueryData(snapshot.key as any, snapshot.data);
      }
    },
  };
}

export function useAuth() {
  return useWrappedAuth();
}

// When the cached data for a query was last fetched (null if never). Lets
// screens refetch on focus only when the cache is actually old, without
// re-deriving the query-key convention.
export function queryDataUpdatedAt<Query extends PlotlistFunctionReference<"query">>(
  query: Query,
  args?: Record<string, any>,
): number | null {
  return queryClient.getQueryState(queryKeyFor(query, args) as any)?.dataUpdatedAt ?? null;
}

export function useQuery<Query extends PlotlistFunctionReference<"query">>(
  query: Query,
  ...args: ArgsOrSkip
): any {
  const name = getFunctionName(query as any);
  const queryArgs = normalizeQueryArgs(args[0]);
  const rpcResult = useTanstackQuery(
    {
      queryKey: ["plotlist-rpc", "query", name, queryArgs],
      queryFn: ({ signal }) =>
        callQuery(query, queryArgs === "skip" ? undefined : (queryArgs as any), { signal }),
      enabled: queryArgs !== "skip",
    },
    queryClient,
  );

  if (queryArgs === "skip") {
    return undefined;
  }

  return rpcResult.data;
}

// Like useQuery, but exposes fetch state so screens can tell "still loading"
// apart from "the server said this does not exist" and offer a retry on error.
// `keepPreviousData` keeps the last args' data on screen while new args load
// (a growing `limit`, a filter change) instead of blanking to a spinner.
export function useQueryState<Query extends PlotlistFunctionReference<"query">>(
  query: Query,
  rawQueryArgs?: Record<string, any> | "skip",
  options?: { keepPreviousData?: boolean },
): {
  data: any;
  isLoading: boolean;
  isError: boolean;
  isFetching: boolean;
  refetch: () => void;
} {
  const name = getFunctionName(query as any);
  const queryArgs = normalizeQueryArgs(rawQueryArgs);
  const rpcResult = useTanstackQuery(
    {
      queryKey: ["plotlist-rpc", "query", name, queryArgs],
      queryFn: ({ signal }) =>
        callQuery(query, queryArgs === "skip" ? undefined : (queryArgs as any), { signal }),
      enabled: queryArgs !== "skip",
      ...(options?.keepPreviousData ? { placeholderData: keepPreviousData } : {}),
    },
    queryClient,
  );

  return {
    data: queryArgs === "skip" ? undefined : rpcResult.data,
    isLoading: queryArgs !== "skip" && rpcResult.isLoading,
    isError: queryArgs !== "skip" && rpcResult.isError,
    isFetching: queryArgs !== "skip" && rpcResult.isFetching,
    refetch: rpcResult.refetch,
  };
}

export function useMutation<Mutation extends PlotlistFunctionReference<"mutation">>(
  mutation: Mutation,
): MutationFn {
  const name = getFunctionName(mutation as any);
  const rpcMutation = useTanstackMutation(
    {
      mutationFn: (args: any) => callMutation(mutation, args),
    },
    queryClient,
  );

  return useMemo(() => {
    const buildMutation = (
      optimisticHandler?: (localStore: LocalStore, args: any) => unknown,
    ) => {
      const wrapped = (async (args?: any) => {
        const generation = getViewerGeneration();
        const optimistic = optimisticHandler ? createLocalStore() : null;
        const invalidationFilter = invalidationFilterForMutation(name, args?.showId);
        const tracking = tracksProgress(name);
        if (tracking) trackingWrites++;
        try {
          if (optimisticHandler) {
            await queryClient.cancelQueries(invalidationFilter);
          }
          if (generation !== getViewerGeneration()) throw new Error("Signed-in account changed");
          optimisticHandler?.(optimistic!.localStore, args);
          const result = await rpcMutation.mutateAsync(args);
          if (tracking) {
            pendingTrackingReads.set(`${name}/${args?.showId ?? ""}`, invalidationFilter);
          } else {
            void queryClient.invalidateQueries({ ...invalidationFilter, refetchType: "active" });
          }
          return result;
        } catch (error) {
          if (generation !== getViewerGeneration()) throw error;
          optimistic?.rollback();
          if (tracking && optimistic) {
            pendingTrackingReads.set(`${name}/${args?.showId ?? ""}`, invalidationFilter);
          }
          throw error;
        } finally {
          if (tracking) finishTrackingWrite();
        }
      }) as MutationFn;
      wrapped.withOptimisticUpdate = (handler) => buildMutation(handler);
      return wrapped;
    };

    return buildMutation();
  }, [name, rpcMutation.mutateAsync]);
}

export function useAction<Action extends PlotlistFunctionReference<"action">>(
  action: Action,
): (args?: any) => Promise<any> {
  const rpcAction = useTanstackMutation(
    {
      mutationFn: (args: any) => callAction(action, args),
    },
    queryClient,
  );

  return useCallback(async (args?: any) => await rpcAction.mutateAsync(args), [
    rpcAction.mutateAsync,
  ]);
}

// Read-only actions (TMDB details, seasons, IMDb ratings, recs) used to run
// as mutations — no cache, no dedupe — so back-navigating to a show refetched
// everything from scratch. This routes them through react-query with a long
// staleTime; mutation invalidation still reaches them via the domain map.
export function useActionQuery<Action extends PlotlistFunctionReference<"action">>(
  action: Action,
  args?: Record<string, any> | "skip",
  options?: { staleTime?: number; gcTime?: number; retry?: false },
): { data: any; isLoading: boolean; isError: boolean; error: Error | null; refetch: () => void } {
  const name = getFunctionName(action as any);
  const queryArgs = args === "skip" ? undefined : args ?? {};
  const result = useTanstackQuery(
    {
      queryKey: ["plotlist-rpc", "action", name, queryArgs],
      queryFn: ({ signal }) => callAction(action, queryArgs, { signal }),
      enabled: args !== "skip",
      staleTime: options?.staleTime ?? 10 * 60_000,
      ...(options?.gcTime !== undefined ? { gcTime: options.gcTime } : {}),
      ...(options?.retry === false ? { retry: false } : {}),
    },
    queryClient,
  );

  return {
    data: args === "skip" ? undefined : result.data,
    isLoading: args !== "skip" && result.isLoading,
    isError: args !== "skip" && result.isError,
    error: args === "skip" ? null : result.error,
    refetch: result.refetch,
  };
}

// Imperative twin of useActionQuery for loaders that can't be hooks (one
// season-details call per season, IMDb lookups keyed by which seasons are on
// screen). Same cache key, so a hook and a fetch for the same args share one
// entry and one in-flight request, and a mutation's invalidation still forces
// the next fetch to go to the server.
export function fetchActionQuery<Action extends PlotlistFunctionReference<"action">>(
  action: Action,
  args?: Record<string, any>,
  options?: { staleTime?: number },
): Promise<any> {
  const name = getFunctionName(action as any);
  const queryArgs = args ?? {};
  return queryClient.fetchQuery({
    queryKey: ["plotlist-rpc", "action", name, queryArgs],
    queryFn: ({ signal }) => callAction(action, queryArgs, { signal }),
    staleTime: options?.staleTime ?? 10 * 60_000,
  });
}

type PaginatedPage = PaginatedResult | undefined;

type PaginationState = {
  // Serialized query args the cursors belong to; a different args key means
  // the consumer changed filters and pagination starts over from page one.
  argsKey: string;
  // Cursors of every page loaded after the first, in order.
  cursors: string[];
};

const NO_CURSORS: string[] = [];

function pageRows(page: PaginatedPage): any[] {
  return (page?.results ?? page?.page ?? EMPTY_PAGE) as any[];
}

// Stable module-level combiner so react-query can structurally share the
// combined result: `pages` keeps its identity while no page's data changed.
function combinePaginatedPages(results: UseQueryResult<PaginatedResult>[]) {
  return {
    pages: results.map((result) => result.data as PaginatedPage),
    firstPageLoading: results.length === 0 || (results[0]?.isLoading ?? true),
    lastPageLoading: results.length > 1 && (results[results.length - 1]?.isLoading ?? false),
  };
}

// Every loaded page is a live react-query observer on its own cache entry
// (one query key per cursor), and `results` is assembled from those entries.
// Earlier pages used to be frozen in component state, so optimistic
// `setPaginatedQuery` patches and mutation invalidation only ever reached the
// last page — rows on older pages kept stale like/read/edit state until the
// screen remounted. Now a cache write to any page repaints it, and
// invalidation refetches all of them.
export function usePaginatedQuery<Query extends PlotlistFunctionReference<"query">>(
  query: Query,
  args: Record<string, any> | "skip",
  options: any,
): {
  results: any[];
  status: "LoadingFirstPage" | "CanLoadMore" | "LoadingMore" | "Exhausted";
  loadMore: (numItems?: number) => void;
} {
  const name = getFunctionName(query as any);
  const numItems = options?.initialNumItems ?? options?.numItems ?? 20;
  const skipped = args === "skip";
  const argsKey = skipped ? "skip" : hashKey([name, args]);
  const [pagination, setPagination] = useState<PaginationState>({ argsKey, cursors: NO_CURSORS });
  const cursors = pagination.argsKey === argsKey ? pagination.cursors : NO_CURSORS;

  const pageQueries = useMemo(() => {
    if (skipped) {
      return [];
    }
    return [null, ...cursors].map((cursor) => {
      const queryArgs = { ...args, paginationOpts: { cursor, numItems } };
      return {
        queryKey: ["plotlist-rpc", "paginated", name, queryArgs] as const,
        queryFn: ({ signal }: { signal?: AbortSignal }) =>
          callQuery<PaginatedResult>(query, queryArgs, { signal }),
      };
    });
    // args is re-created inline by every consumer; argsKey is its identity.
  }, [argsKey, cursors, name, numItems, query, skipped]);

  const { pages, firstPageLoading, lastPageLoading } = useTanstackQueries(
    { queries: pageQueries, combine: combinePaginatedPages },
    queryClient,
  );

  // Offset cursors mean a row can land on two pages after a prepend or a
  // server-side shift (and optimistic prepends hit every cached page), so
  // the first occurrence of an id wins.
  const results = useMemo(() => {
    const seen = new Set<string>();
    const merged: any[] = [];
    for (const page of pages) {
      for (const row of pageRows(page)) {
        // Detailed review pages wrap the document in { review, author, show }.
        const id = row?._id ?? row?.id ?? row?.review?._id;
        if (typeof id === "string") {
          if (seen.has(id)) continue;
          seen.add(id);
        }
        merged.push(row);
      }
    }
    return merged.length === 0 ? EMPTY_PAGE : merged;
  }, [pages]);

  const exhausted = pages.some((page) => page?.isDone === true);
  const nextCursor = pages[pages.length - 1]?.continueCursor ?? null;

  const loadMore = useCallback(
    (_numItems?: number) => {
      if (skipped || firstPageLoading || lastPageLoading || exhausted || !nextCursor) {
        return;
      }
      setPagination((current) => {
        const currentCursors = current.argsKey === argsKey ? current.cursors : NO_CURSORS;
        if (currentCursors.includes(nextCursor)) {
          return current;
        }
        return { argsKey, cursors: [...currentCursors, nextCursor] };
      });
    },
    [argsKey, exhausted, firstPageLoading, lastPageLoading, nextCursor, skipped],
  );

  return {
    results: skipped ? EMPTY_PAGE : results,
    // Skipped queries keep reporting "CanLoadMore" (never loading, never
    // done), matching the disabled-query state consumers already handle.
    status: skipped
      ? "CanLoadMore"
      : firstPageLoading
        ? "LoadingFirstPage"
        : lastPageLoading
          ? "LoadingMore"
          : exhausted
            ? "Exhausted"
            : "CanLoadMore",
    loadMore,
  };
}
