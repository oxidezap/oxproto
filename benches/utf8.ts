import { performance } from "node:perf_hooks";
import { decodeUtf8 } from "../packages/proto/src/utf8.ts";
import { utf8ByteLength, writeUtf8 } from "../packages/proto/src/index.ts";
import { values } from "./backends/common.ts";

const reps = Number(process.env.BENCH_REPS ?? 100_000);
const text = values.utf8.text;
const encoded = new TextEncoder().encode(text);
const decoder = new TextDecoder("utf-8", { fatal: true });
const encoder = new TextEncoder();
const scratch = new Uint8Array(utf8ByteLength(text));

function bench(name: string, operation: () => void): void {
  const warmup = Math.min(10_000, reps);
  for (let index = 0; index < warmup; index++) operation();
  const started = performance.now();
  for (let index = 0; index < reps; index++) operation();
  const elapsed = performance.now() - started;
  console.log(
    JSON.stringify({
      name,
      reps,
      bytes: encoded.length,
      opsPerSecond: (reps / elapsed) * 1000,
      nsPerOp: (elapsed * 1e6) / reps,
    }),
  );
}

bench("decodeUtf8", () => decodeUtf8(encoded, 0, encoded.length));
bench("TextDecoder", () => decoder.decode(encoded));
bench("utf8ByteLength", () => utf8ByteLength(text));
bench("writeUtf8", () => writeUtf8(text, scratch, 0, scratch.length));
bench("TextEncoder", () => encoder.encode(text));
