import { execFileSync, spawn } from "node:child_process";
import { availableParallelism } from "node:os";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const backends = ["oxproto", "protobufjs", "buf", "ts-proto", "protobuf-ts", "google-protobuf"] as const;
const fixtures = ["tinyInt", "tinyString", "medium", "mediumUnknown", "large", "largeSelect", "wide", "utf8", "largePacked", "maps", "oneof"] as const;
const operations = ["decode", "encode"] as const;
const inputs = ["uint8", "buffer"] as const;
const pinCores = (): string[] | null => {
  if (process.env.BENCH_NO_PIN === "1") return null;
  if (process.env.BENCH_CPUS) return process.env.BENCH_CPUS.split(",").map((core) => core.trim()).filter((core) => core !== "");
  try {
    execFileSync("taskset", ["-pc", String(process.pid)], { stdio: "ignore" });
  } catch {
    return null;
  }
  return Array.from({ length: availableParallelism() }, (_, index) => String(index));
};
const cores = pinCores();
let spawned = 0;
const run = (
  backend: string,
  fixture: string,
  operation: string,
  input: string,
): Promise<Record<string, unknown>> =>
  new Promise((resolve, reject) => {
    const core = cores?.[spawned % cores.length];
    spawned += 1;
    const child = core === undefined
      ? spawn(process.execPath, [join(root, "benches/backends", `${backend}.ts`)], { cwd: root, env: { ...process.env, BENCH_FIXTURE: fixture, BENCH_OPERATION: operation, BENCH_INPUT: input } })
      : spawn("taskset", ["-c", core, process.execPath, join(root, "benches/backends", `${backend}.ts`)], { cwd: root, env: { ...process.env, BENCH_FIXTURE: fixture, BENCH_OPERATION: operation, BENCH_INPUT: input } });
    let output = "";
    child.stdout.on("data", (chunk: Buffer) => (output += chunk.toString()));
    child.stderr.on("data", (chunk: Buffer) => process.stderr.write(chunk));
    child.on("close", (code) => {
      if (code !== 0)
        reject(new Error(`${backend}/${fixture}/${operation}/${input} exited with ${code}`));
      else resolve(JSON.parse(output) as Record<string, unknown>);
    });
  });
const order =
  process.env.BENCH_ORDER === "reverse" ? [...backends].reverse() : backends;
const parsedJobs = Number(process.env.BENCH_JOBS ?? availableParallelism());
const jobs = Number.isSafeInteger(parsedJobs) && parsedJobs > 0
  ? Math.min(order.length, parsedJobs)
  : Math.min(order.length, availableParallelism());
const results: Record<string, unknown>[] = [];
if (process.env.BENCH_SEQUENTIAL === "1" || jobs === 1) {
  for (const fixture of fixtures) {
    for (const operation of operations) {
      for (const backend of order) {
        for (const input of operation === "decode" ? inputs : ["uint8"]) {
          results.push(await run(backend, fixture, operation, input));
        }
      }
    }
  }
} else {
  // Every combination still runs in its own fresh process with the same env,
  // reps, warmup, and checks as the sequential run; only the scheduling overlaps.
  const tasks: [string, string, string, string][] = [];
  for (const fixture of fixtures) {
    for (const operation of operations) {
      for (const backend of order) {
        for (const input of operation === "decode" ? inputs : ["uint8"]) {
          tasks.push([backend, fixture, operation, input]);
        }
      }
    }
  }
  const pending = [...tasks];
  const lookup = new Map<string, Record<string, unknown>>();
  const names = new Map<string, string>();
  const staggerMs = Number(process.env.BENCH_STAGGER_MS ?? 500);
  const workers = Array.from({ length: Math.min(jobs, pending.length) }, async (_, worker) => {
    if (staggerMs > 0 && worker > 0) await new Promise((resolve) => setTimeout(resolve, worker * staggerMs));
    while (pending.length > 0) {
      const [backend, fixture, operation, input] = pending.shift()!;
      const row = await run(backend, fixture, operation, input);
      names.set(backend, row["backend"] as string);
      lookup.set(`${fixture}/${operation}/${row["backend"] as string}/${String(row["input"])}`, row);
    }
  });
  await Promise.all(workers);
  for (const fixture of fixtures) {
    for (const operation of operations) {
      for (const backend of order) {
        for (const input of operation === "decode" ? inputs : ["uint8"]) {
          const key = `${fixture}/${operation}/${names.get(backend)}/${operation === "decode" ? input : "null"}`;
          results.push(lookup.get(key)!);
        }
      }
    }
  }
}
console.log(
  JSON.stringify(
    {
      node: process.version,
      cpuAffinity: process.env.BENCH_CPUS ?? null,
      isolated: true,
      fixtures,
      operations,
      decodeInputs: inputs,
      results,
    },
    null,
    2,
  ),
);
