import { strict as assert } from "node:assert";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import {
  createSchema,
  fields,
  packBatch,
  type FieldSpec,
} from "../packages/proto/src/index.ts";
import {
  WASM_SCAN_MIN_BYTES,
  WASM_SCAN_MIN_MESSAGES,
  loadWasm,
  scanBatch,
  scanBatchPortable,
  scanBatchWasm,
  shouldUseWasmBatchScan,
} from "../packages/proto/src/wasm.ts";

const wasmBytes = readFileSync("packages/proto/wasm/oxproto.wasm");

interface Item {
  readonly id?: number;
  readonly label?: string;
}
const Item = createSchema<Item>([
  { number: 1, name: "id", kind: "uint32" },
  { number: 2, name: "label", kind: "string" },
]);

test("wasm module loads and exports the scanner surface", async () => {
  const wasm = await loadWasm(wasmBytes);
  assert.ok(wasm.memory instanceof WebAssembly.Memory);
  assert.equal(typeof wasm.alloc, "function");
  assert.equal(typeof wasm.reset, "function");
  assert.equal(typeof wasm.memory_used, "function");
  assert.equal(typeof wasm.scan_batch, "function");
  wasm.reset();
  assert.equal(wasm.memory_used(), 0);
  const ptr = wasm.alloc(16);
  assert.notEqual(ptr, 0);
  assert.equal(wasm.memory_used() >= 16, true);
  wasm.reset();
  assert.equal(wasm.memory_used(), 0);
});

test("wasm scan matches the portable scan on a small batch", async () => {
  const wasm = await loadWasm(wasmBytes);
  const messages = [
    Item.encode({ id: 1, label: "one" }),
    Item.encode({ label: "two" }),
    Item.encode({ id: 3 }),
  ];
  const batch = packBatch(messages);
  const portable = scanBatchPortable(batch, [2, 1, 2]);
  const viaWasm = scanBatchWasm(wasm, batch, [2, 1, 2]);
  assert.equal(viaWasm.count, portable.count);
  assert.deepEqual([...viaWasm.records], [...portable.records]);
  assert.ok(viaWasm.bytesUsed > 0);
});

test("scanBatch switches to wasm only past both thresholds", async () => {
  assert.equal(WASM_SCAN_MIN_MESSAGES, 128);
  assert.equal(WASM_SCAN_MIN_BYTES, 1_048_576);
  const small = packBatch([Item.encode({ id: 1 })]);
  assert.equal(shouldUseWasmBatchScan(small), false);
  const many = packBatch(
    Array.from({ length: 129 }, () => Item.encode({ id: 1 })),
  );
  assert.equal(shouldUseWasmBatchScan(many), false);
  const bigMessage = Item.encode({ label: "x".repeat(WASM_SCAN_MIN_BYTES) });
  const big = packBatch(
    Array.from({ length: 129 }, () => bigMessage),
  );
  assert.equal(shouldUseWasmBatchScan(big), true);
  const wasm = await loadWasm(wasmBytes);
  const viaScan = scanBatch(wasm, big, [2]);
  const portable = scanBatchPortable(big, [2]);
  assert.equal(viaScan.count, portable.count);
  assert.deepEqual([...viaScan.records], [...portable.records]);
});

test("wasm scan rejects malformed field bytes with a RangeError", async () => {
  const wasm = await loadWasm(wasmBytes);
  const batch = packBatch([Uint8Array.from([0x08, 0x80])]);
  assert.throws(() => scanBatchWasm(wasm, batch, [1]), {
    name: "RangeError",
    message: "WASM scan failed with code -3",
  });
});

test("wasm scan helpers reject empty batches and field zero", async () => {
  const wasm = await loadWasm(wasmBytes);
  assert.throws(
    () => scanBatchWasm(wasm, { buffer: new Uint8Array(0), offsets: new Uint32Array([0]) }, [1]),
    RangeError,
  );
  const batch = packBatch([Item.encode({ id: 1 })]);
  assert.throws(() => scanBatchWasm(wasm, batch, [0]), RangeError);
  assert.throws(() => scanBatchPortable(batch, [0]), RangeError);
});

test("scanners skip unknown-heavy payloads identically to fields()", async () => {
  const encodeVarintForTest = (value: number): number[] => {
    const out: number[] = [];
    let current = value;
    while (current >= 128) {
      out.push((current & 127) | 128);
      current = Math.floor(current / 128);
    }
    out.push(current);
    return out;
  };
  const parts = [0x08, 42];
  for (let n = 100; n < 300; n++)
    parts.push(...encodeVarintForTest((n << 3) | 2), 3, 1, 2, 3);
  parts.push(0x12, 2, 0x68, 0x69);
  const message = Uint8Array.from(parts);
  const batch = packBatch(Array.from({ length: 8 }, () => message));
  const expected: number[] = [];
  let headerLength = 4 + batch.offsets.byteLength;
  for (let index = 0; index < 8; index++) {
    const start = batch.offsets[index]!;
    for (const slice of fields(message)) {
      if (slice.number === 1 || slice.number === 2)
        expected.push(
          slice.number,
          headerLength + start + slice.valueStart,
          headerLength + start + slice.end,
        );
    }
  }
  const portable = scanBatchPortable(batch, [1, 2]);
  assert.deepEqual([...portable.records], expected);
  const wasm = await loadWasm(wasmBytes);
  const viaWasm = scanBatchWasm(wasm, batch, [1, 2]);
  assert.deepEqual([...viaWasm.records], expected);
});

test("specs used by the wasm scanner keep wire identifiers stable", () => {
  const specs: readonly FieldSpec[] = Item.fields;
  assert.deepEqual(
    specs.map((spec) => [spec.number, spec.name]),
    [
      [1, "id"],
      [2, "label"],
    ],
  );
});
