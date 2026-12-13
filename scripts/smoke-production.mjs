// Run after deployment from the checkout that produced dist/. Anonymous
// reads only. A cold Vibe lookup can incur one query embedding.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { setTimeout as delay } from "node:timers/promises";
import { require as loadTypeScript } from "tsx/cjs/api";

const { buildHomepageFeedRefreshRouteSummary } = loadTypeScript(
  "../lib/homepageFeedRefreshRoute.ts", import.meta.url,
);

const origin = "https://plotlist.app";
async function request(url, payload) {
  const response = await fetch(url, {
    signal: AbortSignal.timeout(30000),
    method: payload ? "POST" : "GET",
    headers: { "user-agent": "PlotlistReleaseCheck/1.0", "content-type": "application/json" },
    body: payload && JSON.stringify(payload),
  });
  assert(response.ok, `${payload?.name ?? url} failed with HTTP ${response.status}`);
  return response;
}

async function action(name, args = {}, host = origin) {
  const start = Date.now();
  const response = await request(host + "/api/rpc/action", { name, args });
  const { result } = await response.json();
  assert(result != null, name);
  console.log(host, name, Date.now() - start, "ms");
  return result;
}

function entry(html) {
  const path = html.match(/src="(\/_expo\/static\/js\/web\/[^"?]+\.js)/)?.[1];
  assert(path, "Missing web entry");
  return path;
}
const digest = (bytes) => createHash("sha256").update(bytes).digest("hex");
const local = entry(await readFile("dist/index.html", "utf8"));
const expected = digest(await readFile("dist" + local));
for (const host of [origin, "https://www.plotlist.app"]) {
  // Static assets and the HTML shell can propagate at different times.
  // Always require exact equality, including on the last attempt.
  for (let attempt = 0; ; attempt++) {
    try {
      const remote = entry(await (await request(host + "/")).text());
      assert.equal(remote, local, host);
      const response = await request(host + remote);
      assert.match(response.headers.get("content-type") ?? "", /javascript/);
      assert.equal(digest(new Uint8Array(await response.arrayBuffer())), expected, host);
      break;
    } catch (error) {
      if (attempt === 3) throw error;
      console.warn(host, "bundle check failed, retrying", error.message);
      await delay(3000);
    }
  }
  console.log(host, "matches local bundle", expected.slice(0, 12));
}
const home = await action("shows:getHomeCatalog");
assert(!home.diagnostics?.failedCategories?.length, "Home upstream error");
for (const key of ["risingNow", "breakoutPremieres", "criticsChoice", "quickPicks", "airingToday", "trendingDay", "trendingWeek"]) {
  assert(home[key]?.length, key);
}
assert.equal(Object.keys(home.providers).length, 9);
for (const [key, rows] of Object.entries(home.providers)) assert(rows.length, key);
const { body } = await buildHomepageFeedRefreshRouteSummary({ loadCatalog: async () => home });
for (const item of body.actionItems) console.warn(item.severity, item.code, item.message);
assert.notEqual(body.status, "critical", "Home composition or freshness failed");
const sections = [
  { category: "trending_day", page: 1 }, { category: "fresh_premieres", page: 1 },
  { category: "apple_tv", page: 4 }, { category: "prime_video", page: 4 },
];
for (const host of [origin, "https://plotlist.ethanmckanna.workers.dev"]) {
  const result = await action("shows:getSearchDiscover", { sections }, host);
  for (const { category } of sections) {
    assert(result[category]?.length, category);
    console.log(category, result[category].length);
  }
}
const personal = await action("embeddings:getPersonalizedRecommendations", {
  limit: 8, limitPerRail: 8, utcOffsetMinutes: -new Date().getTimezoneOffset(),
});
assert(personal.forYou?.length && Array.isArray(personal.rails));
const legacy = await action("embeddings:getPersonalizedRecommendations", { limit: 8 });
assert(Array.isArray(legacy) && legacy.length);
const hits = await action("shows:searchCatalog", { text: "Severance", limit: 5 });
assert.equal(hits.filter((row) => row.title === "Severance" && row.year === 2022).length, 1);
assert.equal(hits[0].externalId, "95396");
const showId = hits[0].showId;
assert(showId);
const similar = await action("embeddings:getSimilarShows", { showId, limit: 8 });
assert(similar.length && similar.every((row) => row.showId && row.showId !== showId && row.title !== "Severance"));
assert.equal(new Set(similar.map((row) => row.showId)).size, similar.length);
const previews = await action("embeddings:getFacetPreviews", { facetKeys: ["cozy-crime", "dark-comedy", "cozy-crime"] });
assert(previews.length === 2 && previews.every((row) => row.posters?.length));
// The production D1 compound-query limit is lower than local SQLite's.
const { FACET_DEFS } = loadTypeScript("../lib/plotlist/facets.ts", import.meta.url);
const facetKeys = FACET_DEFS.slice(0, 40).map(({ key }) => key);
const batch = await action("embeddings:getFacetPreviews", { facetKeys });
assert.deepEqual(batch.map(({ key }) => key), facetKeys);
assert(batch.every((row) => row.posters?.length));
const vibe = await action("embeddings:searchByVibe", {
  query: "quiet eerie workplace thriller with a surreal double life and secrets", limit: 8,
});
assert.equal(vibe.length, 8);
assert.equal(new Set(vibe.map((row) => row._id)).size, 8);
console.log("Production checks passed.");
