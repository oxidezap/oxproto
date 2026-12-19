import { spawnSync } from "node:child_process";

const pairs = Number(process.env.BENCH_PAIRS ?? 5);
const reps = process.env.BENCH_REPS ?? "20000";
const backends = [
  "oxproto",
  "protobufjs",
  "buf",
  "ts-proto",
  "protobuf-ts",
  "google-protobuf",
] as const;

type Result = { backend: string; opsPerSecond: number };
function runBackend(backend: string, operation: string): Result {
  const child = spawnSync(
    process.execPath,
    [`benches/backends/${backend}.ts`],
    {
      encoding: "utf8",
      env: {
        ...process.env,
        BENCH_FIXTURE: "medium",
        BENCH_OPERATION: operation,
        BENCH_INPUT: "uint8",
        BENCH_REPS: reps,
      },
    },
  );
  if (child.status !== 0) throw new Error(child.stderr);
  return JSON.parse(child.stdout) as Result;
}

const ratios = new Map<string, number[]>();
for (let index = 0; index < pairs; index++) {
  for (const operation of ["encode", "decode"] as const) {
    const reference = runBackend(backends[index % 2 === 0 ? 0 : 0], operation);
    for (const backend of backends) {
      const candidate = runBackend(backend, operation);
      if (candidate.backend === reference.backend) continue;
      const key = `${operation}: ${reference.backend} / ${candidate.backend}`;
      const values = ratios.get(key) ?? [];
      values.push(reference.opsPerSecond / candidate.opsPerSecond);
      ratios.set(key, values);
    }
  }
}

const summarize = (ratiosForKey: number[]) => {
  const sorted = [...ratiosForKey].sort((left, right) => left - right);
  return {
    pairs: sorted.length,
    medianRatio: sorted[Math.floor(sorted.length / 2)]!,
    minRatio: sorted[0]!,
    maxRatio: sorted[sorted.length - 1]!,
    ratios: sorted,
  };
};
console.log(
  JSON.stringify(
    {
      fixture: "medium",
      comparisons: [...ratios].map(([name, values]) => ({
        comparison: name,
        ...summarize(values),
      })),
    },
    null,
    2,
  ),
);
