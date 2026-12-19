import * as protobuf from "protobufjs";
import { Medium } from "../packages/benchmark-fixtures/generated/bench.ts";

const maxIterations = Number(process.env.FUZZ_ITERS ?? 1000);
const budgetMs = Number(process.env.FUZZ_MS ?? 5000);
let seed = Number(process.env.FUZZ_SEED ?? 1) >>> 0;
const random = (): number => {
  seed ^= seed << 13;
  seed ^= seed >>> 17;
  seed ^= seed << 5;
  return (seed >>> 0) / 4294967296;
};
const pick = <T>(values: readonly T[]): T =>
  values[Math.floor(random() * values.length)]!;
const alphabet = ["a", "Z", "0", " ", "ação", "中文", "😀", "é", "\n", "\""];
const randomString = (): string =>
  Array.from(
    { length: Math.floor(random() * 12) },
    () => pick(alphabet),
  ).join("");
const randomUint64 = (): bigint => {
  const choices = [
    0n,
    1n,
    127n,
    128n,
    300n,
    16384n,
    4294967295n,
    BigInt(Math.floor(random() * 1_000_000)),
    (1n << 64n) - 1n,
  ];
  return pick(choices);
};

const proto = protobuf.loadSync("benches/fixtures/bench.proto");
const pbMedium = proto.lookupType("Medium");

const isLongLike = (
  value: Record<string, unknown>,
): value is Record<string, unknown> & { low: number; high: number } =>
  typeof value.low === "number" &&
  typeof value.high === "number" &&
  typeof value.unsigned === "boolean" &&
  Object.keys(value).length === 3;

const normalize = (value: unknown): unknown => {
  if (typeof value === "bigint") return value.toString();
  if (
    value &&
    typeof value === "object" &&
    !(value instanceof Uint8Array) &&
    !Array.isArray(value) &&
    isLongLike(value as Record<string, unknown>)
  ) {
    const long = value as unknown as { low: number; high: number; unsigned: boolean };
    const unsigned =
      (BigInt(long.high >>> 0) << 32n) | BigInt(long.low >>> 0);
    return long.unsigned
      ? unsigned.toString()
      : (unsigned >= 1n << 63n ? unsigned - (1n << 64n) : unsigned).toString();
  }
  if (Array.isArray(value)) return value.map(normalize);
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [key, entry] of Object.entries(
      value as Record<string, unknown>,
    )) {
      if (entry === undefined) continue;
      const normalized = normalize(entry);
      if (Array.isArray(normalized) && normalized.length === 0) continue;
      if (
        normalized &&
        typeof normalized === "object" &&
        Object.keys(normalized).length === 0
      )
        continue;
      out[key] = normalized;
    }
    return out;
  }
  return value;
};

const started = Date.now();
let iterations = 0;
while (iterations < maxIterations && Date.now() - started < budgetMs) {
  const value = {
    name: randomString(),
    items: Array.from({ length: Math.floor(random() * 4) }, () => ({
      id: randomUint64(),
      label: randomString(),
      tags: Array.from({ length: Math.floor(random() * 3) }, randomString),
    })),
    scores: Array.from({ length: Math.floor(random() * 6) }, () =>
      Math.floor(random() * 100000),
    ),
    meta:
      random() < 0.5
        ? undefined
        : {
            active: random() < 0.5,
            updatedAt: randomUint64(),
            source: randomString(),
          },
  };
  const canonical = {
    ...(value.name === "" ? {} : { name: value.name }),
    items: value.items.map((item) => ({
      ...(item.id === 0n ? {} : { id: item.id }),
      ...(item.label === "" ? {} : { label: item.label }),
      tags: item.tags,
    })),
    scores: value.scores,
    ...(value.meta
      ? {
          meta: {
            ...(value.meta.active ? { active: true } : {}),
            ...(value.meta.updatedAt === 0n
              ? {}
              : { updatedAt: value.meta.updatedAt }),
            ...(value.meta.source === "" ? {} : { source: value.meta.source }),
          },
        }
      : {}),
  };
  const oxBytes = Medium.encode(canonical);
  const pbBytes = pbMedium
    .encode(
      pbMedium.create({
        ...canonical,
        items: canonical.items.map((item) => ({
          ...item,
          id: item.id?.toString(),
        })),
        meta: canonical.meta && {
          ...canonical.meta,
          updatedAt: canonical.meta.updatedAt?.toString(),
        },
      }),
    )
    .finish();
  if (Buffer.from(oxBytes).toString("hex") !== Buffer.from(pbBytes).toString("hex")) {
    throw new Error(
      `encode mismatch at iteration ${iterations}: ${JSON.stringify(value, (_key, entry) =>
        typeof entry === "bigint" ? entry.toString() : entry,
      )}`,
    );
  }
  const oxDecoded = Medium.decode(oxBytes);
  const pbDecoded = pbMedium.decode(oxBytes);
  const stable = (entry: unknown): string =>
    JSON.stringify(entry, (_key, nested) => {
      if (nested && typeof nested === "object" && !Array.isArray(nested)) {
        return Object.fromEntries(
          Object.entries(nested as Record<string, unknown>).sort(([a], [b]) =>
            a < b ? -1 : a > b ? 1 : 0,
          ),
        );
      }
      return nested;
    });
  if (stable(normalize(oxDecoded)) !== stable(normalize(pbDecoded))) {
    throw new Error(
      `decode mismatch at iteration ${iterations}: ox=${JSON.stringify(normalize(oxDecoded))} pb=${JSON.stringify(normalize(pbDecoded))}`,
    );
  }
  iterations += 1;
}

console.log(
  JSON.stringify({ iterations, seed: Number(process.env.FUZZ_SEED ?? 1) }),
);
