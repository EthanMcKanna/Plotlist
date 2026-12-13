import { z } from "zod";

import { deferBackgroundWork } from "../_lib/background";
import { getRpcEdgeCacheTtl, readRpcEdgeCache, writeRpcEdgeCache } from "../_lib/edge-cache";
import { jsonEncoded, withJsonRoute } from "../_lib/http";
import { setRequestAccessToken, setRequestRefreshToken } from "../_lib/request-auth";
import { runRpcHandler } from "../_lib/rpc";

const requestSchema = z.object({
  name: z.string().min(1),
  args: z.unknown().optional(),
  accessToken: z.string().optional(),
  refreshToken: z.string().optional(),
});

export default withJsonRoute(requestSchema, async ({ body, req, res }) => {
  if (body.accessToken) {
    setRequestAccessToken(req, body.accessToken);
  }
  if (body.refreshToken) {
    setRequestRefreshToken(req, body.refreshToken);
  }

  // User-independent queries serve straight from the colo cache when warm —
  // no D1 involved. Null results are never cached so a just-ingested entity
  // can't be masked by a stale miss.
  const cacheTtl = getRpcEdgeCacheTtl("query", body.name);
  if (cacheTtl !== null) {
    const cached = await readRpcEdgeCache("query", body.name, body.args ?? {});
    if (cached) {
      return jsonEncoded(res, 200, cached);
    }
  }

  const result = await runRpcHandler("query", body.name, {
    args: body.args ?? {},
    req,
  });
  const encoded = JSON.stringify({ result });
  if (cacheTtl !== null && result != null) {
    deferBackgroundWork(
      writeRpcEdgeCache("query", body.name, body.args ?? {}, result, cacheTtl, encoded),
      "rpc query edge cache write",
    );
  }
  return jsonEncoded(res, 200, encoded);
});
