import codspeedPlugin from "@codspeed/vitest-plugin";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

export default defineConfig({
  plugins: [codspeedPlugin()],
  resolve: {
    // Generated fixtures import the package by name. Resolve it to the
    // TypeScript source so benches run on a fresh checkout without dist.
    alias: {
      "@oxidezap/proto": fileURLToPath(
        new URL("./packages/proto/src/index.ts", import.meta.url),
      ),
    },
  },
  test: {
    pool: "forks",
    setupFiles: ["bench/setup.ts"],
    // `--no-liftoff` compiles each WebAssembly function once, with the
    // optimizing compiler, on its first call. With default tiering, V8
    // recompiles hot functions later on a background thread and the
    // compiler memory lands inside whichever measurement is running.
    execArgv: ["--no-liftoff", "--wasm-wrapper-tiering-budget=1"],
    maxWorkers: 1,
    fileParallelism: false,
    hookTimeout: 120_000,
    testTimeout: 120_000,
    benchmark: {
      include: ["bench/**/*.bench.ts"],
    },
  },
});
