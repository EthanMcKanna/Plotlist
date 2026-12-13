import { readFile } from "node:fs/promises";
import { require as loadTypeScript } from "tsx/cjs/api";

const {
  getHomeEditorialDailyChart,
  getHomeEditorialSeedEntriesByRationale,
  HOME_EDITORIAL_DEMAND_SOURCE_IDS,
  HOME_EDITORIAL_RESEARCH_SOURCES,
} = loadTypeScript("../lib/homeEditorialSeeds.ts", import.meta.url);

const DEFAULT_TIMEOUT_MS = 15_000;
const MAX_LIVE_CHART_AGE_DAYS = 2;
const MS_PER_DAY = 24 * 60 * 60 * 1000;
const AUDIT_NOW_ENV = process.env.PLOTLIST_HOME_DEMAND_AUDIT_NOW;
const LIVE_CHART_HTML_FILE_ENV =
  process.env.PLOTLIST_HOME_DEMAND_AUDIT_HTML_FILE;

function escapeRegex(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function decodeJsonStringFragment(value) {
  return JSON.parse(`"${value.replace(/"/g, '\\"')}"`);
}

function getStartOfUtcDay(value) {
  const timestamp = Date.parse(value);
  if (!Number.isFinite(timestamp)) return NaN;
  const date = new Date(timestamp);
  return Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate());
}

// The Nuxt payload is a devalue table of references. Resolve only the
// specific US TV connection, never unrelated charts or recommendation nodes.
function readNuxtChart(json) {
  const table = JSON.parse(json);
  const entities = table.find((entry) => entry && Object.hasOwn(entry, "ROOT_QUERY"));
  const query = table[entities?.ROOT_QUERY];
  const key = Object.keys(query ?? {}).find((key) => {
    if (!key.startsWith("streamingCharts(")) return false;
    const { country, filter, after } = JSON.parse(key.slice("streamingCharts(".length, -1));
    return country === "US" && !after && filter?.objectType === "SHOW" && !filter.startDate &&
      filter.category === "DAILY_POPULARITY_SAME_CONTENT_TYPE";
  });
  if (!key) throw new Error("Missing US daily TV chart connection");
  const connection = table[query[key]];
  const edges = table[connection?.edges];
  if (!Array.isArray(edges) || edges.length < 10) throw new Error("Incomplete US daily TV chart");
  const rows = edges.slice(0, 10).map((index) => {
    const edge = table[index];
    const info = table[edge.streamingChartInfo];
    const id = table[table[edge.node]?.__ref];
    if (!id?.startsWith("Show:")) throw new Error("Expected TV show reference");
    const show = table[entities[id]];
    const content = table[show?.['content({"country":"US","language":"en"})']];
    return { title: table[content?.title], rank: table[info?.rank], updatedAt: table[info?.updatedAt] };
  }).sort((a, b) => a.rank - b.rank);
  if (rows.some(({ title, rank, updatedAt }, i) =>
    typeof title !== "string" || !title.trim() || rank !== i + 1 || !updatedAt ||
    updatedAt.slice(0, 10) !== rows[0].updatedAt.slice(0, 10))) {
    throw new Error("Missing or inconsistent US TV chart title, position or date");
  }
  return { titles: rows.map((row) => row.title), updatedAt: rows[0].updatedAt };
}

function extractJustWatchDailyTvChart(html) {
  const nuxt = html.match(/<script\b[^>]*\bid=["']__NUXT_DATA__["'][^>]*>([\s\S]*?)<\/script>/i);
  if (nuxt) return readNuxtChart(nuxt[1]);
  const edgeMatches = [
    ...html.matchAll(
      /\.edges\.(\d+)"[\s\S]{0,700}?"node":\{"type":"id","generated":false,"id":"([^"]+)"/g,
    ),
  ];
  const topEdges = edgeMatches
    .map((match) => ({
      index: Number(match[1]),
      id: match[2],
    }))
    .filter((edge) => Number.isInteger(edge.index) && edge.index >= 0 && edge.index < 10)
    .sort((left, right) => left.index - right.index)
    .slice(0, 10);

  if (topEdges.length !== 10) {
    throw new Error(`Expected 10 JustWatch chart edges, found ${topEdges.length}`);
  }

  const titles = topEdges.map((edge) => {
    const contentPattern = new RegExp(
      `"\\$?${escapeRegex(edge.id)}\\.content\\([^)]*\\)":\\{"title":"([^"]+)"`,
    );
    const title = html.match(contentPattern)?.[1];
    if (!title) {
      throw new Error(`Could not resolve JustWatch title for ${edge.id}`);
    }
    return decodeJsonStringFragment(title);
  });

  const updatedAt = html.match(
    /\.edges\.0\.streamingChartInfo":\{"rank":1[\s\S]*?"updatedAt":"([^"]+)"/,
  )?.[1];

  return {
    titles,
    updatedAt: updatedAt ?? null,
  };
}

async function fetchText(url) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), DEFAULT_TIMEOUT_MS);
  try {
    const response = await fetch(url, {
      headers: {
        "user-agent": "PlotlistHomeDemandAudit/1.0",
      },
      signal: controller.signal,
    });
    if (!response.ok) {
      throw new Error(`HTTP ${response.status} ${response.statusText}`);
    }
    return await response.text();
  } finally {
    clearTimeout(timeout);
  }
}

async function fetchLiveChartHtml(url) {
  if (LIVE_CHART_HTML_FILE_ENV) {
    return readFile(LIVE_CHART_HTML_FILE_ENV, "utf8");
  }
  return fetchText(url);
}

function compareTitles(expectedTitles, liveTitles) {
  return expectedTitles.flatMap((expected, index) => {
    const live = liveTitles[index];
    return live === expected
      ? []
      : [`#${index + 1}: expected "${expected}", got "${live ?? "missing"}"`];
  });
}

function findTitlesOutsideAcceptedSet(acceptedTitles, liveTitles) {
  return liveTitles.flatMap((title, index) =>
    acceptedTitles.has(title)
      ? []
      : [
          `#${index + 1}: live chart title "${title}" is not in the accepted source-backed current-demand set`,
        ],
  );
}

function getSnapshotFreshnessError(snapshot, now = new Date()) {
  const checkedAtDay = getStartOfUtcDay(snapshot.checkedAt);
  const currentDay = getStartOfUtcDay(now.toISOString());
  if (!Number.isFinite(checkedAtDay) || !Number.isFinite(currentDay)) {
    return "The checked-in JustWatch chart snapshot has an invalid checkedAt date";
  }

  const ageDays = Math.floor((currentDay - checkedAtDay) / MS_PER_DAY);
  if (ageDays < 0) {
    return `The checked-in JustWatch chart snapshot is dated ${Math.abs(ageDays)} day(s) in the future`;
  }
  if (ageDays > snapshot.maxAgeDays) {
    return `The checked-in JustWatch chart snapshot is ${ageDays} day(s) old; refresh within ${snapshot.maxAgeDays} day(s)`;
  }
  return null;
}

function getLiveChartFreshnessError(liveChart, now = new Date()) {
  if (!liveChart.updatedAt) {
    return "The live JustWatch chart is missing updatedAt metadata";
  }

  const updatedAtDay = getStartOfUtcDay(liveChart.updatedAt);
  const currentDay = getStartOfUtcDay(now.toISOString());
  if (!Number.isFinite(updatedAtDay) || !Number.isFinite(currentDay)) {
    return `The live JustWatch chart has an invalid updatedAt date: ${liveChart.updatedAt}`;
  }

  const ageDays = Math.floor((currentDay - updatedAtDay) / MS_PER_DAY);
  if (ageDays < 0) {
    return `The live JustWatch chart updatedAt is dated ${Math.abs(ageDays)} day(s) in the future`;
  }
  if (ageDays > MAX_LIVE_CHART_AGE_DAYS) {
    return `The live JustWatch chart updatedAt is ${ageDays} day(s) old; expected a daily source updated within ${MAX_LIVE_CHART_AGE_DAYS} day(s)`;
  }
  return null;
}

function getAuditNow() {
  if (!AUDIT_NOW_ENV) return new Date();
  const timestamp = Date.parse(AUDIT_NOW_ENV);
  if (!Number.isFinite(timestamp)) {
    throw new Error(
      `PLOTLIST_HOME_DEMAND_AUDIT_NOW is not a valid date: ${AUDIT_NOW_ENV}`,
    );
  }
  return new Date(timestamp);
}

async function main() {
  const auditNow = getAuditNow();
  const chart = getHomeEditorialDailyChart(auditNow);
  const source = HOME_EDITORIAL_RESEARCH_SOURCES[chart.sourceId];
  if (!source?.url || source.checkedAt !== chart.checkedAt || new Set(chart.titles).size !== 10) {
    throw new Error("Chart source, date or title count is invalid");
  }
  const snapshot = {
    ...chart, sourceUrl: source.url, acceptedTitleOrders: [chart.titles, ...chart.alternateTitleOrders],
  };
  const acceptedSourceBackedTitles = new Set(
    getHomeEditorialSeedEntriesByRationale("current_demand", auditNow)
      .filter(({ provenance }) => provenance.sourceIds.some((id) => HOME_EDITORIAL_DEMAND_SOURCE_IDS.includes(id)))
      .map(({ title }) => title),
  );
  const freshnessError = getSnapshotFreshnessError(
    snapshot,
    auditNow,
  );
  if (freshnessError) {
    console.error("Home current-demand audit failed:");
    console.error(`Source: ${snapshot.sourceUrl}`);
    console.error(`Checked-in source id: ${snapshot.sourceId}`);
    console.error(`- ${freshnessError}`);
    process.exit(1);
  }

  const liveChart = extractJustWatchDailyTvChart(
    await fetchLiveChartHtml(snapshot.sourceUrl),
  );
  if (new Set(liveChart.titles).size !== 10) throw new Error("Duplicate titles in US daily TV chart");
  const liveFreshnessError = getLiveChartFreshnessError(liveChart, auditNow);
  if (liveFreshnessError) {
    console.error("Home current-demand audit failed:");
    console.error(`Source: ${snapshot.sourceUrl}`);
    console.error(`Checked-in source id: ${snapshot.sourceId}`);
    console.error(`- ${liveFreshnessError}`);
    process.exit(1);
  }

  const matchesAcceptedOrder = snapshot.acceptedTitleOrders.some(
    (titles) => compareTitles(titles, liveChart.titles).length === 0,
  );
  const mismatches = matchesAcceptedOrder
    ? []
    : findTitlesOutsideAcceptedSet(
        acceptedSourceBackedTitles,
        liveChart.titles,
      );

  if (mismatches.length > 0) {
    console.error("Home current-demand audit failed:");
    console.error(`Source: ${snapshot.sourceUrl}`);
    console.error(`Checked-in source id: ${snapshot.sourceId}`);
    mismatches.forEach((mismatch) => console.error(`- ${mismatch}`));
    process.exit(1);
  }

  console.log("Home current-demand audit passed.");
  console.log(`Source: ${snapshot.sourceUrl}`);
  console.log(`Checked-in source id: ${snapshot.sourceId}`);
  console.log(`Checked at: ${snapshot.checkedAt}`);
  if (liveChart.updatedAt) console.log(`Live chart updated at: ${liveChart.updatedAt}`);
  console.log(`Titles: ${liveChart.titles.join(" | ")}`);
}

await main();
