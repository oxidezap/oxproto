import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, rmSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import { build } from "esbuild";
import { loadWasm } from "../packages/proto/src/wasm.ts";

// MEMORY_MODE values are documented in benches/README.md.
// Only spawned children are sampled, never the parent harness.
const mode = process.env.MEMORY_MODE ?? "ts";
if (mode !== "ts" && mode !== "dist" && mode !== "both") throw new Error(`unknown MEMORY_MODE ${mode}`);

const operations = Number(process.env.MEMORY_OPS ?? 100_000);
const backends = [
  ["oxproto", "uint8"],
  ["oxproto", "buffer"],
  ["protobufjs", "uint8"],
  ["protobufjs", "buffer"],
  ["buf", "uint8"],
  ["ts-proto", "uint8"],
  ["protobuf-ts", "uint8"],
  ["google-protobuf", "uint8"],
] as const;
const fixtures = ["tinyInt", "tinyString", "medium", "mediumUnknown", "large", "largeSelect", "wide", "utf8", "largePacked", "maps", "oneof"] as const;

const distDir = ".cache/memory-dist";
const distBuildOptions = {
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node22",
  minify: false,
  treeShaking: false,
  sourcemap: false,
  legalComments: "none",
  packages: "external",
} as const;

async function buildDistBackends(): Promise<void> {
  if (!existsSync("packages/proto/dist/index.js"))
    throw new Error("dist-artifact mode requires packages/proto/dist; run npm run build first");
  rmSync(distDir, { recursive: true, force: true });
  mkdirSync(distDir, { recursive: true });
  for (const backend of new Set(backends.map(([name]) => name))) {
    await build({
      ...distBuildOptions,
      entryPoints: [`benches/backends/${backend}.ts`],
      outfile: `${distDir}/${backend}.mjs`,
      logLevel: "error",
    });
  }
}

const measure = (entryFor: (backend: string) => string, modeLabel: string) =>
  fixtures.flatMap((fixture) =>
    backends.map(([backend, input]) => {
      const child = spawnSync(process.execPath, ["--expose-gc", entryFor(backend)], {
        env: {
          ...process.env,
          BENCH_FIXTURE: fixture,
          BENCH_OPERATION: "decode",
          BENCH_INPUT: input,
          BENCH_REPS: String(operations),
        },
        encoding: "utf8",
      });
      if (child.status !== 0) throw new Error(child.stderr);
      const sample = JSON.parse(child.stdout) as {
        backend: string;
        memory: Record<string, number | undefined>;
      };
      return { mode: modeLabel, fixture, backend: sample.backend, ...sample.memory };
    }),
  );

const afterWorkloadAndGc = [
  ...(mode === "ts" || mode === "both" ? measure((backend) => `benches/backends/${backend}.ts`, "ts-source") : []),
  ...(mode === "dist" || mode === "both"
    ? ((await buildDistBackends(), measure((backend) => `${distDir}/${backend}.mjs`, "dist-artifact")))
    : []),
];
const wasm = await loadWasm(await readFile("packages/proto/wasm/oxproto.wasm"));
const report = {
  schema: "oxproto.memory/v1",
  generatedAt: new Date().toISOString(),
  command: `MEMORY_MODE=${mode} MEMORY_OPS=${operations} node benches/memory.ts`,
  operations,
  notes: [
    "ts-source rows price the Node type-stripping pipeline and TypeScript adapters (dev surface); dist-artifact rows price shipped JS on both sides and are the gate comparison.",
    "WASM scanBatch copy elimination is outside the run gate: the decode workload never calls scanBatch, so it is measured nowhere here and left untouched.",
  ],
  distBuild:
    mode === "ts"
      ? null
      : {
          bundler: "esbuild",
          entryPoints: "benches/backends/*.ts",
          outDir: distDir,
          options: { ...distBuildOptions },
        },
  afterWorkloadAndGc,
  wasmInitialBytes: wasm.memory.buffer.byteLength,
  wasmPeakBytes: wasm.memory.buffer.byteLength,
  wasmMemoryGrowCount: 0,
};
console.log(JSON.stringify(report, null, 2));
if (process.env.MEMORY_RECORD) await writeFile(process.env.MEMORY_RECORD, JSON.stringify(report, null, 2));
