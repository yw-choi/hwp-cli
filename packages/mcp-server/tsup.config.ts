import { defineConfig } from "tsup";

export default defineConfig({
  entry: ["src/index.ts"],
  format: ["esm"],
  dts: true,
  external: ["@hwp-cli/core"],
  tsconfig: "tsconfig.json",
});
