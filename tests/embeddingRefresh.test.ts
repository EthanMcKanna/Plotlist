import { afterEach, beforeEach, describe, expect, it, jest } from "@jest/globals";
import { initDb } from "../api/_lib/db";
import { runEmbeddingRefreshTick } from "../api/_lib/embedding-refresh";
import { EMBEDDING_DIMENSIONS, EMBEDDING_VERSION } from "../lib/plotlist/embeddingDoc";
import { initVectorizeIndex } from "../worker/vectorize";
import { createD1Binding, createMigratedSqlite, sqliteAvailable, type SqliteDatabase } from "./fixtures/sqliteD1";

const describeSqlite = sqliteAvailable ? describe : describe.skip;
const original = { GEMINI_API_KEY: process.env.GEMINI_API_KEY, TMDB_API_KEY: process.env.TMDB_API_KEY };
const values = Array(EMBEDDING_DIMENSIONS).fill(0);
values[0] = 1;

let sqlite: SqliteDatabase;
let written: string[];
const readState = () => sqlite.prepare("select status,input_hash,embedded_at from show_embedding_state").all()[0];
const readFacets = () => sqlite.prepare("select facet_key from show_facets").all().map((row) => row.facet_key);

describeSqlite("incremental embedding refresh", () => {
  beforeEach(() => {
    sqlite = createMigratedSqlite();
    initDb(createD1Binding(sqlite));
    process.env.GEMINI_API_KEY = process.env.TMDB_API_KEY = "test";
    written = [];
    initVectorizeIndex({
      async getByIds() { return []; },
      async query() { return { matches: [] }; },
      async upsert(vectors) { written.push(...vectors.map((item) => item.id)); },
      async deleteByIds() {},
    });
    sqlite.exec(`
      insert into shows (id,external_source,external_id,title,search_text,created_at,updated_at)
        values ('s','tmdb','7','Example','example',0,0);
      insert into show_facets values ('f','s','previous',0.85,1,0);
    `);
    sqlite.prepare("insert into show_embedding_state values ('st','s',7,?,'good','changed','stale',0,null,123,1)")
      .run(EMBEDDING_VERSION);
    sqlite.prepare("insert into facet_defs values ('f','cozy-crime','drama','Cozy Crime','description',?,?,1,0)")
      .run(EMBEDDING_VERSION, JSON.stringify(values));
  });

  afterEach(() => {
    jest.restoreAllMocks();
    for (const [key, value] of Object.entries(original)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });

  it("preserves the richer document and retries later on a transient enrichment failure", async () => {
    const fetch = jest.spyOn(globalThis, "fetch").mockResolvedValue({ status: 503, ok: false } as Response);
    expect(await runEmbeddingRefreshTick()).toMatchObject({ deferred: 1, embedded: 0 });
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(readState()).toEqual({ status: "stale", input_hash: "good", embedded_at: 123 });
    expect(readFacets()).toEqual(["previous"]);
    expect(written).toHaveLength(0);
  });

  it("does not spend tokens or drop facets with missing, incompatible or invalid calibration", async () => {
    const fetch = jest.spyOn(globalThis, "fetch").mockResolvedValue({ ok: true, json: async () => ({}) } as Response);
    for (const calibration of [null, { embeddingVersion: "other" }, {
      embeddingVersion: EMBEDDING_VERSION, facets: { "cozy-crime": { mean: 0.25, std: 0 } },
    }]) {
      sqlite.prepare("insert or replace into ingest_sync_meta (key,value,updated_at) values ('facet_calibration',?,0)")
        .run(JSON.stringify(calibration));
      expect(await runEmbeddingRefreshTick()).toMatchObject({ skipped: expect.stringContaining("calibration") });
    }
    expect(fetch).toHaveBeenCalledTimes(3);
    expect(written).toHaveLength(0);
    expect(readFacets()).toEqual(["previous"]);
    expect(readState().status).toBe("stale");
  });

  it("uses calibrated scores and finishes the state update with the facet replacement", async () => {
    sqlite.prepare("insert into ingest_sync_meta (key,value,updated_at) values ('facet_calibration',?,0)")
      .run(JSON.stringify({ embeddingVersion: EMBEDDING_VERSION, facets: { "cozy-crime": { mean: 0.25, std: 0.1 } } }));
    const fetch = jest.spyOn(globalThis, "fetch")
      .mockResolvedValueOnce({ ok: true, json: async () => ({}) } as Response)
      .mockResolvedValueOnce({ ok: true, json: async () => ({ embeddings: [{ values }] }) } as Response);
    expect(await runEmbeddingRefreshTick()).toMatchObject({ embedded: 1, deferred: 0 });
    expect(readState().status).toBe("embedded");
    expect(readState().input_hash).not.toBe("good");
    expect(readFacets()).toEqual(["cozy-crime"]);
    expect(written).toEqual(["s"]);
    expect(await runEmbeddingRefreshTick()).toEqual({ processed: 0 });
    expect(fetch).toHaveBeenCalledTimes(2);
  });
});
