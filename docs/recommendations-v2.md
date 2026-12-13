# Recommendations v2 — semantic foundation

Status: shipped 2026-07. This replaces the never-run v1 embedding scaffolding
(`show_embeddings` / `show_embedding_jobs`, model `gemini-embedding-2-preview`,
0 rows ever written) with a real, catalog-wide semantic layer.

## Goals

1. Every meaningful show in the catalog has a rich, intentional embedding.
2. A single foundation powers: similar shows, personalized For-You ranking,
   home rails, facet/category browsing ("shows sorted by groups"), vibe
   search, and taste profiles — no per-feature model hacks.
3. Cheap to keep fresh (incremental, hash-driven), cheap to re-rank (ANN via
   Vectorize, metadata in D1), and versioned so re-embeds are non-events.

## Architecture

```
TMDB ingest (existing minute cron)
      │  upsert shows + tmdb_details_cache
      ▼
show_embedding_state (D1)         ← doc hash decides staleness
      │  stale rows drained by EMBEDDING_REFRESH_CRON (worker)
      │  bulk backfill by scripts/embed-catalog.ts (local, resumable)
      ▼
embedding doc (lib/plotlist/embeddingDoc.ts)
      │  gemini-embedding-2, versioned document text,
      │  outputDimensionality 1536, L2-normalized client-side
      ▼
Vectorize index `plotlist-shows-v2` (1536 dims, cosine)   ← the ONLY vector store
      +
show_facets (D1)                  ← top facets per show, from facet_defs taxonomy
      ▼
api/_lib/recs.ts                  ← profiles and candidate retrieval
api/_lib/discovery.ts             ← shared retrieval for Ask, vibes and saved lists
```

### Why this shape

- **Vectorize, not D1 vectors**: brute-force cosine over 100k+ × 1536 floats
  cannot run in a Worker (128 MB memory, 30s CPU); JSON vectors in D1 would
  also eat gigabytes of the 10 GB cap. Vectorize is on the paid plan already,
  does real ANN, and `getByIds` returns raw values when we need to do local
  math (centroids, attribution).
- **One vector per show** serves similarity and search. Live queries use
  `task: search result | query: {text}`, following
  [Google's Embedding 2 guidance](https://ai.google.dev/gemini-api/docs/embeddings).
  Document and facet inputs retain their versioned text. Changing those
  inputs requires a version bump, re-embedding and facet recalibration.
- **1536 dims**: Vectorize's max; MRL truncation from 3072→1536 loses ~1% on
  retrieval benchmarks. Vectors are re-normalized after truncation (Gemini
  only pre-normalizes the full 3072).
- **Facets as first-class data**: a curated 119-entry taxonomy across 8 groups
  (`lib/plotlist/facets.ts`) is embedded once and every
  show gets its top facets stored in D1. This gives deterministic, indexable
  category browsing and human-readable reasons ("Cozy Crime") without
  running vector math at request time. Per-facet z-score calibration stats
  from the backfill are stored in `ingest_sync_meta.facet_calibration` so the
  worker's incremental refresh scores new shows on the same scale.

## Embedding document

Built by `buildShowEmbeddingDocV2` from the `shows` row plus TMDB enrichment
(`keywords`, `credits`, `content_ratings` — added to the ingest warm list).
Structured, labeled lines; ~250–350 tokens typical:

```
Title: Breaking Bad (2008–2013, ended)
Type: scripted crime drama
Genres: Crime, Drama, Thriller
Keywords: drug cartel, high school teacher, terminal illness, antihero, meth, new mexico
Created by: Vince Gilligan
Cast: Bryan Cranston, Aaron Paul, Anna Gunn, Dean Norris
Network: AMC · Language: English · Country: US
Format: 5 seasons, 62 episodes, ~47 min
Audience: adults (TV-MA)
Premise: A chemistry teacher diagnosed with cancer partners with a former
student to cook methamphetamine...
```

Rules:
- Field labels always present in the same order → stable geometry.
- Keywords capped at 14, cast at 6, overview at ~1200 chars.
- Shows without enrichment still embed from the base row (title/genres/
  overview/language/year) — never block on TMDB.
- `input_hash` = fnv1a of the doc text + embedding version; any change marks
  the row stale.

## Versioning

- `EMBEDDING_VERSION = "shows-v2-ge2-1536"` (model + dims baked in).
- A version bump = new Vectorize index + full re-embed via the backfill
  script, then flip `EMBEDDING_VERSION`/index binding. Old index deleted after
  verification. D1 state rows are per-version, so a bump naturally re-queues
  everything.

## Coverage & cost (measured 2026-07-09)

- 226,558 shows in D1. Embedding priority:
  - **Wave 1**: user-attached + popularity ≥ 2 or vote_count ≥ 5 (~55k)
  - **Wave 2**: remainder with a real overview (≥ 40 chars) (~70k)
  - Skip: metadata-only stubs (regional talk/news with no overview) — they
    would only add noise near the origin.
- gemini-embedding-2 text: $0.20/1M tokens sync. Measured ~156 tokens/doc →
  wave 1 ≈ **$1.35**, full build well under $5; facets ≈ pennies. Incremental
  refresh (worker) is capped by a daily token guard
  (`embedding_daily_tokens:<date>` watermark in `ingest_sync_meta`,
  2M tokens/day ≈ $0.40/day worst case).
- Vectorize storage: ~190M stored dims ≈ $0.10/mo.

## Personalization

### Viewer history

`lib/plotlist/tasteSignals.ts` groups evidence by show. Profile and onboarding
favorites count once. A drop or an explicit series rating below 2.5 out of 5
overrides passive viewing. Episode ratings form one confidence-weighted
average when the series has no rating. Diary activity saturates at 0.45 per
title. Dated evidence decays with a 180-day half-life and a 25% floor.

`api/_lib/recs.ts` combines up to 48 positive and 24 negative seeds. The
negative centroid gains influence with repeated evidence, up to 0.35.
Disliked themes also reduce facet affinity. The 24-hour D1 profile cache
uses a fingerprint of the model, embedding version, favorites, statuses,
ratings and recent diary aggregates. The existing vector index is unchanged.

### Retrieval and ordering

Home runs one nearest-neighbor query and fetches facet candidates in
parallel. The ranker blends relative distance with percentile rank within
the returned neighborhood. Ties share a percentile. It then weighs the
viewer's strongest matching themes, vote averages shrunk toward 7.0, debut
year and popularity. Each new pick penalizes similar genres and facets,
especially those of the previous pick. Facet shelves exclude the entire
personalized pool and claim titles only when they can render.

When vectors are unavailable or the neighborhood is too small, the same
history supplies positive and negative genre weights for live catalog and
popular candidates. Both paths exclude seen shows. The Home client gives
selected streaming services a small bonus and rotates nearby peers while
keeping the leading matches stable.

Trending combines recent distinct viewers per activity type with daily,
weekly and rising lists. New uses premiere dates including returning
seasons. Acclaimed prioritizes ratings with enough votes. Quick favors
verified short runtimes and rejects known runtimes over 42 minutes.
A catalog edit cannot reset a show's release date. A historical editorial
chart can supply a "today" label only on its snapshot date.

The focused regression suites cover taste separation, sparse histories,
freshness and query counts. Real-world quality still needs evaluation
against held-out viewing or engagement data.

```sh
npm test -- 'tests/(homeRecommendationQuality|recsHomeRails|recsRanking|rpcPerformance|embeddingDiscovery|embeddingRefresh|geminiEmbeddings)'
```

## Request-time surfaces

- **Home** ranks the vector neighborhood once and retrieves the viewer's
  strongest categories in parallel. If the viewer has exhausted the
  neighborhood, the combined response interleaves unseen category picks
  before deduplicating the remaining rails.
- **Similar Shows** combines relative vector scores, shared categories
  and cached TMDB co-watch signals. A partial result keeps its vector
  matches and fills empty slots with distinct recommendations.
- **Vibe search, Ask and saved vibes** share a candidate pool of up to 80
  vector neighbors, 12 indexed text hits and 20 explicit category matches.
  Apply constraints before calibrating scores. Exact titles and category
  matches can surface even without a vector. Only personal Ask uses recent
  profile facets as a tiebreaker and excludes watched shows. An active
  refinement can reuse the previous constraints and mix in the selected
  show's vector. Saved lists reuse their stored query vector, exclude
  removals before ranking and skip retrieval at capacity.
- **Memory** loads up to 500 shows from the viewer's own history, giving
  priority to the requested dates. Date-only searches stay in D1. Descriptive
  searches compare exact vectors and recover missing embeddings through
  the title, original title, overview and genres.
- **Blend** compares every eligible match against each partner's own
  similarity distribution. The weaker match has the most influence.
  Ask and Blend validate model explanations against the eligible IDs,
  cap their effect on rank and fill missing picks deterministically.
- **Profile and social discovery** enforce visibility before comparing
  profiles. Discovery reads recent cached vectors in one batch and limits
  cold builds. Opening a profile validates its full signal fingerprint.

## Freshness

The ingest loop calls `markStaleEmbeddingsFromIngest` to nominate new and
changed shows. Every five minutes the refresh job enriches stale rows,
checks the document hashes, embeds changed documents and upserts the
vectors. D1 commits each show's category replacements and completion
marker together. A TMDB 404 parks the row. Transient enrichment failures
leave it queued and preserve the last successful document. Missing or
incompatible facet calibration stops the batch before paid embedding.

## Operational notes

- Backfill: `npx tsx scripts/embed-catalog.ts --wave 1` (resumable; checkpoints
  in `scratch/embed-catalog.sqlite`; `--dry-run` prints token/cost estimates;
  hard `--max-spend-usd` guard).
- Worker secret: `GEMINI_API_KEY` (wrangler secret). Local dev: `.dev.vars`.
- Vectorize has no local simulator parity for all ops — request-time code
  degrades gracefully (similar shows → TMDB path, For You → trending path)
  when the binding or vectors are missing.
