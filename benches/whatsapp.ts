import { strict as assert } from "node:assert";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { performance } from "node:perf_hooks";
import {
  fields,
  packBatch,
  readLength32,
  readVarint,
  type FieldRef,
} from "@oxidezap/proto";
import { loadWasm, scanBatch, scanBatchWasm } from "../packages/proto/src/wasm.ts";
import { WebMessageInfo } from "../packages/benchmark-fixtures/generated/whatsapp.ts";

const require = createRequire(import.meta.url);
const protobufjs =
  require("../.cache/bench-generated/protobufjs/bench.cjs") as {
    WebMessageInfo: {
      decode(bytes: Uint8Array): unknown;
      encode(value: unknown): { finish(): Uint8Array };
    };
  };

const thumbnail = Uint8Array.from({ length: 4_096 }, (_, index) => index % 251);
const value = {
  key: {
    remoteJid: "120363401234567890@g.us",
    fromMe: true,
    id: "3EB0A7F1C2D34E5F6789",
    participant: "15551234567@s.whatsapp.net",
  },
  message: {
    extendedTextMessage: {
      text: "A reproducible WhatsApp-shaped benchmark message with a link preview.",
      matchedText: "https://example.test/oxproto",
      jpegThumbnail: thumbnail,
      contextInfo: {
        stanzaId: "3EB0A7F1C2D34E5F6788",
        participant: "15557654321@s.whatsapp.net",
        remoteJid: "120363401234567890@g.us",
      },
      doNotPlayInline: true,
      thumbnailHeight: 720,
      thumbnailWidth: 1_280,
    },
  },
  messageTimestamp: 1_725_000_000n,
  status: 3,
  participant: "15557654321@s.whatsapp.net",
  messageC2STimestamp: 1_725_000_001n,
};

const wire = WebMessageInfo.encode(value);
const protobufValue = {
  ...value,
  messageTimestamp: Number(value.messageTimestamp),
  messageC2STimestamp: Number(value.messageC2STimestamp),
};
const protobufWire = protobufjs.WebMessageInfo.encode(protobufValue).finish();
const checkBytes = (actual: Uint8Array, expected: Uint8Array) => {
  assert.equal(
    actual.length,
    expected.length,
    "encoders must produce equally sized wire messages",
  );
  for (let index = 0; index < expected.length; index++)
    assert.equal(
      actual[index],
      expected[index],
      `encoders differ at byte ${index}; actual=${[...actual.subarray(index - 4, index + 5)]}; expected=${[...expected.subarray(index - 4, index + 5)]}`,
    );
};
checkBytes(protobufWire, wire);

type WhatsAppSelectionFields = {
  key: {
    id: FieldRef<string | undefined>;
    remoteJid: FieldRef<string | undefined>;
  };
  messageTimestamp: FieldRef<bigint | undefined>;
  message: {
    extendedTextMessage: {
      text: FieldRef<string | undefined>;
      contextInfo: { remoteJid: FieldRef<string | undefined> };
    };
  };
};
const selection = WebMessageInfo.select((fields) => {
  const root = fields as unknown as WhatsAppSelectionFields;
  return {
    id: root.key.id,
    remoteJid: root.key.remoteJid,
    timestamp: root.messageTimestamp,
    text: root.message.extendedTextMessage.text,
    contextRemoteJid: root.message.extendedTextMessage.contextInfo.remoteJid,
  };
});
const timestampSelection = WebMessageInfo.select((fields) => ({
  timestamp: fields.messageTimestamp,
}));
const batchSize = Number(process.env.BENCH_BATCH_SIZE ?? 128);
const batch = packBatch(Array.from({ length: batchSize }, () => wire));
const fullReps = Number(process.env.BENCH_REPS ?? 2_000);
const selectiveReps = Number(process.env.BENCH_SELECT_REPS ?? 10_000);
const batchReps = Number(process.env.BENCH_BATCH_REPS ?? 500);
const wasmBatchSize = Math.floor(1_048_576 / wire.length) + 1;
const wasmBatch = packBatch(Array.from({ length: wasmBatchSize }, () => wire));
const wasmBatchReps = Number(process.env.BENCH_WASM_BATCH_REPS ?? 25);

type Projection = {
  id: string | undefined;
  remoteJid: string | undefined;
  timestamp: bigint | undefined;
  text: string | undefined;
  contextRemoteJid: string | undefined;
};

const projectProtobufjs = (decoded: unknown): Projection => {
  const message = decoded as {
    key?: { id?: string; remoteJid?: string };
    messageTimestamp?: bigint | number | { toString(): string };
    message?: {
      extendedTextMessage?: {
        text?: string;
        contextInfo?: { remoteJid?: string };
      };
    };
  };
  return {
    id: message.key?.id,
    remoteJid: message.key?.remoteJid,
    timestamp:
      message.messageTimestamp === undefined
        ? undefined
        : BigInt(message.messageTimestamp.toString()),
    text: message.message?.extendedTextMessage?.text,
    contextRemoteJid:
      message.message?.extendedTextMessage?.contextInfo?.remoteJid,
  };
};

const checkFull = (decoded: unknown) => {
  const message = decoded as {
    key?: { id?: string; remoteJid?: string };
    message?: {
      extendedTextMessage?: {
        jpegThumbnail?: Uint8Array;
        contextInfo?: { remoteJid?: string };
      };
    };
  };
  assert.equal(message.key?.id, value.key.id);
  assert.equal(message.key?.remoteJid, value.key.remoteJid);
  assert.equal(
    message.message?.extendedTextMessage?.jpegThumbnail?.length,
    thumbnail.length,
  );
  assert.equal(
    message.message?.extendedTextMessage?.contextInfo?.remoteJid,
    value.message.extendedTextMessage.contextInfo.remoteJid,
  );
};
const checkProjection = (projection: Projection) => {
  assert.equal(projection.id, value.key.id);
  assert.equal(projection.remoteJid, value.key.remoteJid);
  assert.equal(projection.timestamp, value.messageTimestamp);
  assert.equal(projection.text, value.message.extendedTextMessage.text);
  assert.equal(
    projection.contextRemoteJid,
    value.message.extendedTextMessage.contextInfo.remoteJid,
  );
};

const stringDecoder = new TextDecoder("utf-8", { fatal: true });
const legacyPath = <T>(
  bytes: Uint8Array,
  path: readonly number[],
  read: (bytes: Uint8Array, state: { offset: number }) => T,
): T | undefined => {
  const descend = (range: Uint8Array, index: number): T[] =>
    fields(range)
      .filter((field) => field.number === path[index])
      .flatMap((field) => {
        const state = { offset: field.valueStart };
        if (index === path.length - 1) return [read(range, state)];
        const length = readLength32(range, state);
        return descend(
          range.subarray(state.offset, state.offset + length),
          index + 1,
        );
      });
  return descend(bytes, 0).at(-1);
};
const legacyProjection = (bytes: Uint8Array): Projection => {
  const readString = (range: Uint8Array, state: { offset: number }): string => {
    const length = readLength32(range, state);
    const start = state.offset;
    state.offset += length;
    return stringDecoder.decode(range.subarray(start, state.offset));
  };
  return {
    id: legacyPath(bytes, [1, 3], readString),
    remoteJid: legacyPath(bytes, [1, 1], readString),
    timestamp: legacyPath(bytes, [3], (range, state) =>
      BigInt.asUintN(64, readVarint(range, state)),
    ),
    text: legacyPath(bytes, [2, 6, 1], readString),
    contextRemoteJid: legacyPath(bytes, [2, 6, 4, 4], readString),
  };
};
const legacyDecodeBatch = (packed: typeof batch): Projection[] => {
  const results = new Array<Projection>(packed.offsets.length - 1);
  for (let index = 0; index < results.length; index++)
    results[index] = legacyProjection(
      packed.buffer.subarray(
        packed.offsets[index]!,
        packed.offsets[index + 1]!,
      ),
    );
  return results;
};

const measure = (
  name: string,
  backend: string,
  reps: number,
  messagesPerOp: number,
  operation: () => void,
) => {
  const warmup = Math.min(500, reps);
  for (let index = 0; index < warmup; index++) operation();
  const started = performance.now();
  for (let index = 0; index < reps; index++) operation();
  const elapsed = performance.now() - started;
  return {
    workload: name,
    backend,
    reps,
    messagesPerOp,
    opsPerSecond: (reps / elapsed) * 1_000,
    messagesPerSecond: ((reps * messagesPerOp) / elapsed) * 1_000,
    nsPerMessage: (elapsed * 1e6) / (reps * messagesPerOp),
  };
};

checkFull(WebMessageInfo.decode(wire));
checkFull(protobufjs.WebMessageInfo.decode(wire));
checkProjection(selection.decode(wire));
checkProjection(legacyProjection(wire));
checkProjection(projectProtobufjs(protobufjs.WebMessageInfo.decode(wire)));
assert.equal(selection.decodeBatch(batch).length, batchSize);
for (const decoded of selection.decodeBatch(batch)) checkProjection(decoded);
for (const decoded of legacyDecodeBatch(batch)) checkProjection(decoded);
for (let index = 0; index < batchSize; index++)
  checkProjection(projectProtobufjs(protobufjs.WebMessageInfo.decode(wire)));
assert.ok(wasmBatch.buffer.byteLength > 1_048_576);
const wasm = await loadWasm(await readFile("packages/proto/wasm/oxproto.wasm"));
const wasmScan = scanBatchWasm(wasm, wasmBatch, [3]);
const adaptiveWasmScan = scanBatch(wasm, wasmBatch, [3]);
const timestampField = fields(wire).find((field) => field.number === 3);
assert.ok(timestampField);
assert.equal(wasmScan.count, wasmBatchSize);
assert.equal(adaptiveWasmScan.count, wasmScan.count);
assert.deepEqual(adaptiveWasmScan.records, wasmScan.records);
for (let index = 0; index < wasmBatchSize; index++) {
  const record = index * 3;
  assert.equal(wasmScan.records[record]!, 3);
  assert.equal(
    wasmScan.records[record + 1]!,
    4 +
      wasmBatch.offsets.byteLength +
      wasmBatch.offsets[index]! +
      timestampField.valueStart,
  );
  assert.equal(
    wasmScan.records[record + 2]!,
    4 +
      wasmBatch.offsets.byteLength +
      wasmBatch.offsets[index]! +
      timestampField.end,
  );
}
assert.equal(timestampSelection.decodeBatch(wasmBatch).length, wasmBatchSize);
for (const decoded of timestampSelection.decodeBatch(wasmBatch))
  assert.equal(decoded.timestamp, value.messageTimestamp);
for (let index = 0; index < wasmBatchSize; index++)
  checkFull(WebMessageInfo.decode(wire));

const results = [
  measure("large-decode", "oxproto", fullReps, 1, () =>
    WebMessageInfo.decode(wire),
  ),
  measure("large-decode", "protobufjs", fullReps, 1, () =>
    protobufjs.WebMessageInfo.decode(wire),
  ),
  measure("large-encode", "oxproto", fullReps, 1, () =>
    WebMessageInfo.encode(value),
  ),
  measure("large-encode", "protobufjs", fullReps, 1, () =>
    protobufjs.WebMessageInfo.encode(protobufValue).finish(),
  ),
  measure("selective-decode", "oxproto", selectiveReps, 1, () =>
    selection.decode(wire),
  ),
  measure("selective-decode", "oxproto-path-scans", selectiveReps, 1, () =>
    legacyProjection(wire),
  ),
  measure("selective-decode", "protobufjs", selectiveReps, 1, () =>
    projectProtobufjs(protobufjs.WebMessageInfo.decode(wire)),
  ),
  measure("batch-selective-decode", "oxproto", batchReps, batchSize, () =>
    selection.decodeBatch(batch),
  ),
  measure(
    "batch-selective-decode",
    "oxproto-path-scans",
    batchReps,
    batchSize,
    () => legacyDecodeBatch(batch),
  ),
  measure("batch-selective-decode", "protobufjs", batchReps, batchSize, () => {
    for (let index = 0; index < batchSize; index++)
      projectProtobufjs(protobufjs.WebMessageInfo.decode(wire));
  }),
  measure(
    "wasm-large-batch-timestamp",
    "oxproto-scanBatchWasm",
    wasmBatchReps,
    wasmBatchSize,
    () => scanBatchWasm(wasm, wasmBatch, [3]),
  ),
  measure(
    "wasm-large-batch-timestamp",
    "oxproto-adaptive-scan",
    wasmBatchReps,
    wasmBatchSize,
    () => scanBatch(wasm, wasmBatch, [3]),
  ),
  measure(
    "wasm-large-batch-timestamp",
    "oxproto-js-selection",
    wasmBatchReps,
    wasmBatchSize,
    () => timestampSelection.decodeBatch(wasmBatch),
  ),
  measure(
    "wasm-large-batch-timestamp",
    "oxproto-js-full-decode",
    wasmBatchReps,
    wasmBatchSize,
    () => {
      for (let index = 0; index < wasmBatchSize; index++)
        WebMessageInfo.decode(wire);
    },
  ),
];

console.log(
  JSON.stringify(
    {
      metadata: {
        benchmark: "whatsapp-shaped-v1",
        node: process.version,
        payloadBytes: wire.length,
        batchSize,
        wasmBatchSize,
        wasmBatchInputBytes: wasmBatch.buffer.byteLength,
        fixture: "benches/fixtures/whatsapp.proto",
        fieldReference: "Baileys/packages/baileys/WAProto/WAProto.proto",
        inputPreparedBeforeTiming: true,
        checksRunBeforeTiming: true,
        oxprotoPathScansMethod:
          "the prior selection algorithm, which scans every requested path and nested range independently",
        protobufjsSelectiveAndBatchMethod:
          "full decode followed by equivalent projection in a JavaScript loop",
        wasmLargeBatchMethod:
          "scanBatchWasm scans top-level messageTimestamp fields and returns field-number/value-range records through one WASM ABI call; adaptive scan uses that path only for batches with at least 128 messages and 1 MiB of payload, otherwise it uses the portable JavaScript scanner without repacking or copying",
        limitation:
          "protobufjs has no matching selective decode or PackedProtoBatch API, and scanBatchWasm returns top-level field ranges rather than decoded values or nested paths, so selective and batch rows measure useful end-to-end fallbacks, not identical APIs",
      },
      results,
    },
    null,
    2,
  ),
);
