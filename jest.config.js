// Date-formatting suites assert UTC-rendered output, so pin the timezone
// here as well as in the npm scripts — otherwise a bare `npx jest` (or an
// IDE runner) fails on any machine outside UTC.
process.env.TZ = "UTC";

/** @type {import('jest').Config} */
module.exports = {
  preset: "jest-expo/ios",
  // Transform the ESM decoder used by the router on native and web.
  transformIgnorePatterns: require("jest-expo/ios/jest-preset").transformIgnorePatterns.map(
    (pattern) => pattern.replace("(?!(.pnpm|", "(?!(decode-uri-component|.pnpm|"),
  ),
  roots: ["<rootDir>/tests"],
  setupFilesAfterEnv: ["<rootDir>/tests/setup.ts"],
  testMatch: ["**/*.test.ts", "**/*.test.tsx"],
  clearMocks: true,
};
