import { strict as assert } from "node:assert";
import { spawn } from "node:child_process";
import { test } from "node:test";
import { createSchema } from "../packages/proto/src/index.ts";
import { encodeVarint, fields } from "../packages/proto/src/wire.ts";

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
    const child = spawn(process.execPath, [
      "scripts/oxproto-conformance-testee.ts",
    ]);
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

function fieldBody(response: Uint8Array, number: number): Uint8Array | undefined {
  for (const slice of fields(response)) {
    if (slice.number === number && slice.type === 2) {
      let length = 0;
      let shift = 0;
      let at = slice.valueStart;
      for (;;) {
        const byte = response[at]!;
        at += 1;
        length |= (byte & 127) << shift;
        if ((byte & 128) === 0) break;
        shift += 7;
      }
      return response.slice(at, at + length);
    }
  }
  return undefined;
}

const probe = createSchema<Record<string, unknown>>([
  { number: 1, name: "optional_int32", kind: "int32" },
  { number: 14, name: "optional_string", kind: "string" },
]);
const request = (payload: Uint8Array, messageType?: string): Uint8Array =>
  Uint8Array.from([
    ...lenField(1, payload),
    ...(messageType ? lenField(3, textEncoder.encode(messageType)) : []),
  ]);

test("testee round-trips a TestAllTypesProto3 subset payload", async () => {
  const payload = probe.encode({ optional_int32: 42, optional_string: "hi" });
  const [response] = await exchange([request(payload)]);
  assert.deepEqual(probe.decode(fieldBody(response!, 1)!), {
    optional_int32: 42,
    optional_string: "hi",
  });
});

test("testee answers malformed payloads with parse_error", async () => {
  const [response] = await exchange([
    request(Uint8Array.from([0x08, 0x80])),
  ]);
  assert.match(textDecoder.decode(fieldBody(response!, 3)!), /truncated/);
});

test("testee skips fields outside the supported subset", async () => {
  const payload = Uint8Array.from([
    ...probe.encode({ optional_int32: 1 }),
    ...lenField(777, Uint8Array.from([0x61])),
  ]);
  const [response] = await exchange([request(payload)]);
  assert.match(textDecoder.decode(fieldBody(response!, 6)!), /777/);
});

test("testee skips JSON payloads and unknown message types", async () => {
  const jsonRequest = lenField(2, textEncoder.encode("{}"));
  const unknownRequest = request(new Uint8Array(0), "example.Nope");
  const responses = await exchange([jsonRequest, unknownRequest]);
  assert.match(textDecoder.decode(fieldBody(responses[0]!, 6)!), /JSON/);
  assert.match(textDecoder.decode(fieldBody(responses[1]!, 6)!), /Nope/);
});

test("testee round-trips FailureSet payloads", async () => {
  const failureSet = createSchema<{ failure?: string[] }>([
    { number: 1, name: "failure", kind: "string", repeated: true },
  ]);
  const payload = failureSet.encode({ failure: ["case-a", "case-b"] });
  const [response] = await exchange([
    request(payload, "conformance.FailureSet"),
  ]);
  assert.deepEqual(failureSet.decode(fieldBody(response!, 1)!), {
    failure: ["case-a", "case-b"],
  });
});

test("testee answers sequential requests on one connection", async () => {
  const first = probe.encode({ optional_int32: 1 });
  const second = probe.encode({ optional_int32: 2 });
  const responses = await exchange([request(first), request(second)]);
  assert.equal(responses.length, 2);
  assert.equal(probe.decode(fieldBody(responses[0]!, 1)!).optional_int32, 1);
  assert.equal(probe.decode(fieldBody(responses[1]!, 1)!).optional_int32, 2);
});
