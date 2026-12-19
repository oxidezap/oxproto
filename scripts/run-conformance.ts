import { spawn, spawnSync } from "node:child_process";
import { strict as assert } from "node:assert";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createSchema } from "../packages/proto/src/index.ts";
import { encodeVarint, fields, readLength32 } from "../packages/proto/src/wire.ts";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const testeePath = resolve(root, "scripts/oxproto-conformance-testee.ts");

const externalRunner = process.env.PROTOBUF_CONFORMANCE_RUNNER;
if (externalRunner) {
  const result = spawnSync(externalRunner, [testeePath], {
    cwd: root,
    stdio: "inherit",
  });
  process.exit(result.status ?? 1);
}

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

function frame(message: Uint8Array): Uint8Array {
  const prefix: number[] = [];
  encodeVarint(BigInt(message.length), prefix);
  const out = new Uint8Array(prefix.length + message.length);
  out.set(prefix);
  out.set(message, prefix.length);
  return out;
}

function unframe(stream: Uint8Array): Uint8Array[] {
  const frames: Uint8Array[] = [];
  let at = 0;
  while (at < stream.length) {
    let length = 0;
    let shift = 0;
    for (;;) {
      const byte = stream[at]!;
      at += 1;
      length |= (byte & 127) << shift;
      if ((byte & 128) === 0) break;
      shift += 7;
    }
    frames.push(stream.slice(at, at + length));
    at += length;
  }
  return frames;
}

function lenField(field: number, body: Uint8Array): Uint8Array {
  const head: number[] = [];
  encodeVarint(BigInt(field * 8 + 2), head);
  encodeVarint(BigInt(body.length), head);
  const out = new Uint8Array(head.length + body.length);
  out.set(head);
  out.set(body, head.length);
  return out;
}

function exchange(requests: Uint8Array[]): Promise<Uint8Array[]> {
  return new Promise((resolvePromise, reject) => {
    const child = spawn(process.execPath, [testeePath], { cwd: root });
    const chunks: Buffer[] = [];
    child.stdout.on("data", (chunk: Buffer) => chunks.push(chunk));
    child.on("error", reject);
    child.on("close", (code) => {
      if (code !== 0) reject(new Error(`testee exited with ${code}`));
      else resolvePromise(unframe(Buffer.concat(chunks)));
    });
    for (const request of requests) child.stdin.write(frame(request));
    child.stdin.end();
  });
}

function responseField(
  response: Uint8Array,
  number: number,
): Uint8Array | string | undefined {
  for (const slice of fields(response)) {
    if (slice.number !== number) continue;
    if (slice.type === 2) {
      const state = { offset: slice.valueStart };
      const length = readLength32(response, state);
      return response.slice(state.offset, state.offset + length);
    }
  }
  return undefined;
}

const nested = createSchema<{ a?: number }>([
  { number: 1, name: "a", kind: "int32" },
]);
const probe = createSchema<Record<string, unknown>>([
  { number: 1, name: "optional_int32", kind: "int32" },
  { number: 7, name: "optional_fixed32", kind: "fixed32" },
  { number: 8, name: "optional_fixed64", kind: "fixed64" },
  { number: 11, name: "optional_float", kind: "float" },
  { number: 12, name: "optional_double", kind: "double" },
  { number: 13, name: "optional_bool", kind: "bool" },
  { number: 14, name: "optional_string", kind: "string" },
  { number: 16, name: "optional_nested_message", kind: "message", message: nested },
  { number: 31, name: "repeated_int32", kind: "int32", repeated: true, packed: true },
]);
const failureSet = createSchema<{ failure?: string[] }>([
  { number: 1, name: "failure", kind: "string", repeated: true },
]);

const request = (
  payload: Uint8Array,
  messageType = "protobuf_test_messages.proto3.TestAllTypesProto3",
): Uint8Array =>
  Uint8Array.from([
    ...lenField(1, payload),
    ...lenField(3, textEncoder.encode(messageType)),
  ]);

const cases: string[] = [];

// Direct runtime targeted checks: maps, oneof, packed and length limits.
{
  const entry = createSchema<{ key?: string; value?: number }>([
    { number: 1, name: "key", kind: "string" },
    { number: 2, name: "value", kind: "uint32" },
  ]);
  const withMap = createSchema<{ counts?: Record<string, number> }>([
    { number: 1, name: "counts", kind: "message", message: entry, map: true, mapKey: "string" },
  ]);
  assert.deepEqual(withMap.decode(withMap.encode({ counts: { a: 1 } })), {
    counts: { a: 1 },
  });
  cases.push("map roundtrip");
}
{
  const schema = createSchema<{
    payload?: { case: "text"; value: string } | { case: "count"; value: number };
  }>([
    { number: 1, name: "text", kind: "string", oneof: "payload" },
    { number: 2, name: "count", kind: "uint32", oneof: "payload" },
  ]);
  assert.deepEqual(
    schema.decode(schema.encode({ payload: { case: "count", value: 0 } })),
    { payload: { case: "count", value: 0 } },
  );
  cases.push("oneof roundtrip");
}
{
  const packed = createSchema<{ values?: readonly number[] }>([
    { number: 1, name: "values", kind: "uint32", repeated: true, packed: true },
  ]);
  assert.deepEqual(packed.decode(packed.encode({ values: [0, 300] })), {
    values: [0, 300],
  });
  assert.throws(() => packed.decode(new Uint8Array(70), { maxBytes: 8 }), {
    code: "size_limit",
  });
  cases.push("packed roundtrip and length limit");
}

// Testee protocol cases.
const scalarPayload = probe.encode({
  optional_int32: -7,
  optional_fixed32: 0xfedcba98,
  optional_fixed64: 9007199254740993n,
  optional_float: 1.5,
  optional_double: -2.25,
  optional_bool: true,
  optional_string: "ação",
  optional_nested_message: { a: 42 },
  repeated_int32: [300, 1, 128],
});
const responses = await exchange([
  request(scalarPayload),
  request(Uint8Array.from([0x08, 0x80]), ),
  request(Uint8Array.from([...lenField(999, Uint8Array.from([1]))])),
  request(
    failureSet.encode({ failure: ["first", "second"] }),
    "conformance.FailureSet",
  ),
  request(new Uint8Array(0), "example.UnknownMessage"),
  request(Uint8Array.from([0x72, 0x05, 0x61])),
]);
assert.equal(responses.length, 6);
const roundTripped = probe.decode(
  responseField(responses[0]!, 1) as Uint8Array,
);
assert.equal(roundTripped["optional_string"], "ação");
assert.equal(roundTripped["optional_int32"], -7);
assert.deepEqual(roundTripped["repeated_int32"], [300, 1, 128]);
assert.deepEqual(roundTripped["optional_nested_message"], { a: 42 });
cases.push("testee scalar and nested roundtrip");
assert.match(
  textDecoder.decode(responseField(responses[1]!, 3) as Uint8Array),
  /truncated/,
);
cases.push("testee malformed varint parse error");
assert.match(
  textDecoder.decode(responseField(responses[2]!, 6) as Uint8Array),
  /999/,
);
cases.push("testee unknown field skipped");
assert.deepEqual(
  failureSet.decode(responseField(responses[3]!, 1) as Uint8Array),
  { failure: ["first", "second"] },
);
cases.push("testee FailureSet roundtrip");
assert.match(
  textDecoder.decode(responseField(responses[4]!, 6) as Uint8Array),
  /UnknownMessage/,
);
cases.push("testee unknown message type skipped");
assert.ok(responseField(responses[5]!, 3) !== undefined);
cases.push("testee truncated field parse error");

process.stdout.write(
  `${JSON.stringify({ suite: "local", cases, passed: cases.length })}\n`,
);
