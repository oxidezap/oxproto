import { spawnSync } from "node:child_process";

const pairs = Number(process.env.BENCH_PAIRS ?? 20);
const summarize = (name: string, ratios: number[]) => {
  const sorted = [...ratios].sort((left, right) => left - right);
  const quantile = (q: number) => sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * q))]!;
  const bootstrap: number[] = [];
  for (let index = 0; index < 5_000; index++) {
    const sample = Array.from({ length: ratios.length }, () => ratios[Math.floor(Math.random() * ratios.length)]!).sort((left, right) => left - right);
    bootstrap.push(sample[Math.floor(sample.length / 2)]!);
  }
  bootstrap.sort((left, right) => left - right);
  return { comparison: name, pairs, medianRatio: quantile(.5), p25: quantile(.25), p75: quantile(.75), bootstrap95: [bootstrap[Math.floor(bootstrap.length * .025)]!, bootstrap[Math.floor(bootstrap.length * .975)]!], ratios };
};

type Result = { backend: string; fixture: string; operation: string; input: string | null; opsPerSecond: number };
const ratios = new Map<string, number[]>();
for (let index = 0; index < pairs; index++) {
  const child = spawnSync(process.execPath, ["benches/run.ts"], { env: { ...process.env, BENCH_ORDER: index % 2 === 0 ? "" : "reverse" }, encoding: "utf8" });
  if (child.status !== 0) throw new Error(child.stderr);
  const report = JSON.parse(child.stdout) as { results: Result[] };
  for (const reference of report.results.filter((item) => item.backend === "@oxidezap/proto")) {
    for (const candidate of report.results) {
      if (candidate.backend === reference.backend || candidate.fixture !== reference.fixture || candidate.operation !== reference.operation || candidate.input !== reference.input) continue;
      const key = `${reference.fixture}/${reference.operation}/${reference.input}: ${reference.backend} / ${candidate.backend}`;
      const values = ratios.get(key) ?? [];
      values.push(reference.opsPerSecond / candidate.opsPerSecond);
      ratios.set(key, values);
    }
  }
}
console.log(JSON.stringify({ comparisons: [...ratios].map(([name, values]) => summarize(name, values)) }, null, 2));
