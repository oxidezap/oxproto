import codspeedPlugin from "@codspeed/vitest-plugin";
import { defineConfig } from "vitest/config";

export default defineConfig({
  plugins: [codspeedPlugin()],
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
