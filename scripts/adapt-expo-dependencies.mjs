// Expo SDK 54 still consumes the old decoder and synchronous image APIs.
// Keep these adapters pinned to known call sites. Remove each
// adapter with its corresponding override when upgrading Expo.
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
function adapt(id, before, after) {
  const path = require.resolve(id);
  const source = readFileSync(path, "utf8");
  if (source.includes(after)) return;
  if (source.split(before).length !== 2) {
    throw new Error(`Review the Plotlist dependency adapter for ${id} after upgrading`);
  }
  writeFileSync(path, source.replace(before, after));
}

adapt(
  "query-string",
  "const decodeComponent = require('decode-uri-component');",
  "const decodeComponent = require('decode-uri-component').default;",
);

// image-size 2 accepts buffers synchronously. Its file API is async.
// Preserve Metro's in-memory zip path and avoid reading a whole image twice.
adapt(
  "metro/private/Assets",
  "const dimensions = isImage ? (0, _imageSize.default)(isImageInput) : null;",
  `const dimensions = !isImage ? null
    : typeof isImageInput === "string"
      ? await require("image-size/fromFile").imageSizeFromFile(isImageInput)
      : (0, _imageSize.default)(isImageInput);`,
);

// Jest 29 uses a default import for glob.sync in its coverage and missing
// module diagnostics. Glob 14 exposes sync directly on the CJS namespace.
for (const [id, file] of [["jest-runtime", "helpers.js"], ["@jest/reporters", "CoverageReporter.js"]]) {
  let entry;
  try {
    entry = require.resolve(id);
  } catch (error) {
    if (error.code === "MODULE_NOT_FOUND") continue;
    throw error;
  }
  adapt(
    join(dirname(entry), file),
    "_interopRequireDefault(require('glob'))",
    "{default: require('glob')}",
  );
}
