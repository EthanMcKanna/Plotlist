import { afterEach, describe, expect, it, jest } from "@jest/globals";

import { embedSearchQuery, embedTexts } from "../api/_lib/gemini";
import { EMBEDDING_DIMENSIONS } from "../lib/plotlist/embeddingDoc";
import { applyConstraintFilters, applyRefinement } from "../lib/askPlotlist";
import { scoreBlendCandidates } from "../lib/blend";
import { blendQueryWithSeed, describeQuery, explainedPicks, rankDiscovery } from "../lib/plotlist/discoveryRanking";

const originalKey = process.env.GEMINI_API_KEY;
const response = (values: number[]) => ({
  ok: true, json: async () => ({ embeddings: [{ values }] }),
}) as Response;

afterEach(() => {
  jest.restoreAllMocks();
  if (originalKey === undefined) delete process.env.GEMINI_API_KEY;
  else process.env.GEMINI_API_KEY = originalKey;
});

describe("embedding request contract", () => {
  it("instructs interactive queries, keeps index documents stable, and unit normalizes truncated output", async () => {
    process.env.GEMINI_API_KEY = "test";
    const fetch = jest.spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(response(Array(EMBEDDING_DIMENSIONS).fill(1)))
      .mockResolvedValueOnce(response([3, 4]));
    await embedSearchQuery("  cozy\n mysteries  ");
    const [doc] = await embedTexts(["Title:  Original"], { dimensions: 2, taskType: "RETRIEVAL_DOCUMENT" });
    expect(doc).toEqual([0.6, 0.8]);
    const requests = fetch.mock.calls.map((call) => JSON.parse(String(call[1]?.body)).requests[0]);
    expect(requests.map((request) => request.content.parts[0].text))
      .toEqual(["task: search result | query: cozy mysteries", "Title:  Original"]);
    for (const request of requests) expect(request).not.toHaveProperty("taskType");
  });

  it.each([400, 403, 429])("doesn't retry interactive HTTP %i or echo the search text", async (status) => {
    process.env.GEMINI_API_KEY = "test";
    const fetch = jest.spyOn(globalThis, "fetch").mockResolvedValue({ ok: false, status } as Response);
    await expect(embedSearchQuery("private history")).rejects.toThrow(new Error("Gemini embed failed (" + status + ")"));
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("rejects zero, corrupt and wrong-sized vectors", async () => {
    const fetch = jest.spyOn(globalThis, "fetch");
    for (const values of [[0, 0], [1, NaN], [1]]) {
      fetch.mockResolvedValueOnce(response(values));
      await expect(embedTexts(["test"], { apiKey: "test", taskType: "RETRIEVAL_DOCUMENT", dimensions: 2 }))
        .rejects.toThrow(/invalid embedding|dims/);
    }
  });
});

describe("hybrid discovery ranking", () => {
  it("keeps a title match without an embedding ahead of relative ANN scores", () => {
    const hits = rankDiscovery(describeQuery("the cafe"), [
      { showId: "weak", title: "A Bakery", semanticScore: 0.6101, facets: [] },
      { showId: "strong", title: "Cafes", semanticScore: 0.6102, facets: [] },
      { showId: "title", title: "The Café", facets: [] },
    ], 3);
    expect(hits.map((hit) => hit.showId)).toEqual(["title", "strong", "weak"]);
  });

  it("breaks close ties with the viewer's interests without changing public search", () => {
    const candidates = ["a", "b"].map((showId) => ({
      showId, title: showId, semanticScore: 0.62, facets: [{ key: showId, score: 0.95 }],
    }));
    const query = describeQuery("mysteries");
    expect(rankDiscovery(query, candidates, 1)[0].showId).toBe("a");
    expect(rankDiscovery(query, candidates, 1, new Map([["b", 1]]))[0].showId).toBe("b");
    expect(rankDiscovery(query, candidates, 1)[0].showId).toBe("a");
  });

  it("anchors on the chosen show and preserves tighter constraints through multiple turns", () => {
    const vector = blendQueryWithSeed([1, 0], [0, 1]);
    expect(Math.hypot(...vector)).toBeCloseTo(1);
    expect(vector[1]).toBeGreaterThan(vector[0]);
    expect(blendQueryWithSeed([1, 0], [0])).toEqual([1, 0]);
    const short = applyRefinement({ semanticQuery: "mysteries", maxEpisodeMinutes: 20, yearMax: 1995 }, "shorter");
    const newer = applyRefinement(short, "newer", { nowYear: 2026 });
    expect(newer).toMatchObject({ yearMin: 2021, yearMax: null, maxEpisodeMinutes: 20 });
    expect(newer.semanticQuery).toContain("shorter episodes");
    expect(applyRefinement(newer, "older", { nowYear: 2026 })).toMatchObject({ yearMin: null, yearMax: 2016 });
  });

  it("matches excluded phrases on word boundaries", () => {
    const candidates = [{ showId: "a", text: "An award winner", onWatchlist: false }, { showId: "b", text: "War drama", onWatchlist: false }];
    expect(applyConstraintFilters(candidates, { semanticQuery: "dramas", excludeTerms: ["war"] })).toEqual([candidates[0]]);
  });

  it("bounds LLM reordering and fills incomplete or duplicated explanations with ranked results", () => {
    const ranked = "abcdefgh".split("").map((showId) => ({ showId }));
    const picks = explainedPicks(ranked, [
      { showId: "x", reason: "invented" }, { showId: "h", reason: "weak" },
      { showId: "c", reason: "useful" }, { showId: "c", reason: "repeat" }, { showId: "a", reason: 2 },
    ], 4, () => "fallback");
    expect(picks.map((item) => item.showId).sort()).toEqual(["a", "b", "c", "d"]);
    expect(picks.find((pick) => pick.showId === "c")?.reason).toBe("useful");
  });

  it("uses each partner's own score distribution when one has much tighter similarities", () => {
    const scores = scoreBlendCandidates([
      { showId: "viewer", simViewer: 0.99, simPartner: 0.21, centroidScore: 0.65 },
      { showId: "both", simViewer: 0.9, simPartner: 0.211, centroidScore: 0.649 },
      { showId: "partner", simViewer: 0.1, simPartner: 0.212, centroidScore: 0.648 },
    ]);
    expect(scores.sort((a, b) => b.semanticScore - a.semanticScore)[0].showId).toBe("both");
  });
});
