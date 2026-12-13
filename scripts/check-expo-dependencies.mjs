// Exercise the installed packages directly, outside of Jest's module mocks.
import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const require = createRequire(import.meta.url);
const router = createRequire(require.resolve("expo-router"));
const query = router("query-string");
const parsed = query.parseUrl("plotlist:///show/42?name=The%20Bear&caption=%E2%9C%93&openSeason=2");
assert.equal(parsed.query.name, "The Bear");
assert.equal(parsed.query.caption, "✓");
assert.equal(parsed.query.openSeason, "2");
assert.equal(query.parse("q=100%").q, "100%");

const assets = require("metro/private/Assets");
const file = "assets/splash-icon.png";
const data = await assets.getAssetData(resolve(file), file, [], "ios", "/assets");
const memory = assets.getAssetSize("png", await readFile(file), file);
assert(data.width > 0 && data.height > 0);
assert.deepEqual({ width: data.width, height: data.height }, memory);

const codegen = createRequire(require.resolve("@react-native/codegen/package.json"));
assert(codegen("glob").sync("targets/*/expo-target.config.*").some((path) => path.includes("widgets")));
const cli = createRequire(createRequire(require.resolve("expo/package.json")).resolve("@expo/cli"));
const tar = cli("tar");
const cwd = await mkdtemp(join(tmpdir(), "plotlist-toolchain-"));
try {
  const file = join(cwd, "sample.tar");
  const output = join(cwd, "output");
  await mkdir(output);
  await writeFile(join(cwd, "sample.txt"), "Plotlist");
  await tar.create({ cwd, file }, ["sample.txt"]);
  await tar.extract({ cwd: output, file });
  assert.equal(await readFile(join(output, "sample.txt"), "utf8"), "Plotlist");
} finally {
  await rm(cwd, { recursive: true, force: true });
}
console.log("Router, Metro, codegen and archive checks passed.");
