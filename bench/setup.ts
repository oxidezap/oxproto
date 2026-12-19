import { existsSync, readFileSync } from "node:fs";
import { loadWasm } from "../packages/proto/src/wasm.ts";

// Background WebAssembly tier-up adds compiler memory and CPU to whichever
// call it lands in. vitest.config.ts disables it with these flags; fail
// instead of measuring with tiering enabled.
for (const flag of ["--no-liftoff", "--wasm-wrapper-tiering-budget=1"]) {
  if (!process.execArgv.includes(flag)) {
    throw new Error(
      `Run benchmarks through vitest.config.ts so the worker gets ${flag}`,
    );
  }
}

// Load the scanner module once, before any measurement. Bench files that
// need it read it back from globalThis.
const wasmPath = "packages/proto/wasm/oxproto.wasm";
if (!existsSync(wasmPath)) {
  throw new Error(
    "packages/proto/wasm/oxproto.wasm is missing; run npm run wasm:build first",
  );
}
(globalThis as { __oxprotoWasm?: unknown }).__oxprotoWasm = await loadWasm(
  readFileSync(wasmPath),
);
