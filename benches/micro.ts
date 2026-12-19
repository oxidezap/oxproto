import { performance } from "node:perf_hooks";
import {
  decodeTinyInt,
  decodeTinyString,
  encodeTinyInt,
  encodeTinyString,
} from "../packages/benchmark-fixtures/generated/bench.ts";
import { utf8ByteLength, writeUtf8 } from "../packages/proto/src/index.ts";
import { readVarint, encodeVarint } from "../packages/proto/src/wire.ts";

const reps = Number(process.env.BENCH_REPS ?? 200_000);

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
      opsPerSecond: (reps / elapsed) * 1000,
      nsPerOp: (elapsed * 1e6) / reps,
    }),
  );
}

const tinyIntBytes = encodeTinyInt({ id: 42n });
const tinyStringBytes = encodeTinyString({ text: "benchmark" });
const utf8Text = "ação 日本語テスト 😀🚀 café";
const utf8Bytes = utf8ByteLength(utf8Text);
const utf8Out = new Uint8Array(utf8Bytes);
const varintBytes = Uint8Array.from([0x96, 0x01]);
const varintOut: number[] = [];

bench("encodeTinyInt", () => encodeTinyInt({ id: 42n }));
bench("decodeTinyInt", () => decodeTinyInt(tinyIntBytes));
bench("encodeTinyString", () => encodeTinyString({ text: "benchmark" }));
bench("decodeTinyString", () => decodeTinyString(tinyStringBytes));
bench("utf8ByteLength", () => utf8ByteLength(utf8Text));
bench("writeUtf8", () => writeUtf8(utf8Text, utf8Out, 0, utf8Bytes));
bench("readVarint", () => readVarint(varintBytes, { offset: 0 }));
bench("encodeVarint", () => {
  varintOut.length = 0;
  encodeVarint(150n, varintOut);
});
