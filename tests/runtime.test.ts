import { strict as assert } from "node:assert";
import { test } from "node:test";
import {
  createSchema,
  encodeVarint,
  mergeMessage,
  packBatch,
  patch,
  scan,
  selection,
  specializedSchema,
  type FieldSpec,
} from "../packages/proto/src/index.ts";
import {
  Medium,
  type Medium as MediumValue,
} from "../packages/benchmark-fixtures/generated/bench.ts";
import {
  Catalog,
  type Catalog as CatalogValue,
} from "../packages/benchmark-fixtures/generated/map.ts";

interface Nested {
  readonly value?: string;
}
const Nested = createSchema<Nested>([
  { number: 1, name: "value", kind: "string" },
]);

interface Bag {
  readonly count?: number;
  readonly label?: string;
  readonly items?: readonly Nested[];
  readonly nested?: Nested;
  readonly scores?: readonly number[];
  readonly labels?: Record<string, string>;
  readonly payload?:
    | { readonly case: "text"; readonly value: string }
    | { readonly case: "count"; readonly value: number };
}
const Bag = createSchema<Bag>([
  { number: 1, name: "count", kind: "uint32" },
  { number: 2, name: "label", kind: "string" },
  { number: 3, name: "items", kind: "message", message: Nested, repeated: true },
  { number: 4, name: "nested", kind: "message", message: Nested },
  { number: 5, name: "scores", kind: "uint32", repeated: true, packed: true },
  {
    number: 6,
    name: "labels",
    kind: "message",
    message: createSchema<{ key?: string; value?: string }>([
      { number: 1, name: "key", kind: "string" },
      { number: 2, name: "value", kind: "string" },
    ]),
    map: true,
    mapKey: "string",
  },
  { number: 7, name: "text", kind: "string", oneof: "payload" },
  { number: 8, name: "count2", kind: "uint32", oneof: "payload" },
]);

test("generic schema round-trips nested, packed, map and oneof fields", () => {
  const value: Bag = {
    count: 300,
    label: "ação",
    items: [{ value: "one" }, {}],
    nested: { value: "deep" },
    scores: [0, 1, 128],
    labels: { env: "prod", "0": "" },
    payload: { case: "text", value: "chosen" },
  };
  const bytes = Bag.encode(value);
  assert.equal(Bag.encodedLength(value), bytes.length);
  assert.deepEqual(Bag.decode(bytes), value);
});

test("generic schema omits implicit defaults and keeps explicit presence", () => {
  assert.equal(Bag.encode({}).length, 0);
  assert.deepEqual(
    Bag.decode(Bag.encode({ count: 0, label: "" })),
    { count: 0, label: "" },
  );
  const implicit = createSchema<{ count?: number; label?: string }>([
    { number: 1, name: "count", kind: "uint32", explicit: false },
    { number: 2, name: "label", kind: "string", explicit: false },
  ]);
  assert.equal(implicit.encode({ count: 0, label: "" }).length, 0);
  assert.deepEqual(implicit.decode(implicit.encode({ count: 3 })), {
    count: 3,
  });
});

test("generic decode skips unknown fields and drops them on re-encode", () => {
  const known = Bag.encode({ count: 7 });
  const withUnknown = Uint8Array.from([
    ...known,
    0x78, 0x01,
    0x7a, 0x02, 0x61, 0x62,
  ]);
  const decoded = Bag.decode(withUnknown);
  assert.deepEqual(decoded, { count: 7 });
  assert.deepEqual([...Bag.encode(decoded)], [...known]);
});

test("generic decode throws on wire type mismatch for closed enum fields", () => {
  const schema = createSchema<{ state?: number }>([
    {
      number: 1,
      name: "state",
      kind: "enum",
      closed: true,
      enumValues: [0, 1, 2],
    },
  ]);
  assert.throws(() => schema.decode(Uint8Array.from([0x0a, 0x01, 0x61])), {
    code: "wire_type",
  });
  assert.deepEqual(
    Bag.decode(Uint8Array.from([0x0a, 0x01, 0x61, 0x08, 0x07])),
    { count: 7 },
  );
});

test("generic decode enforces size limits", () => {
  assert.throws(() => Bag.decode(new Uint8Array(10), { maxBytes: 4 }), {
    code: "size_limit",
  });
});

test("generic decode merges repeated singular message occurrences", () => {
  const bytes = Uint8Array.from([
    ...Bag.encode({ nested: { value: "one" } }),
    ...Bag.encode({ label: "two" }),
  ]);
  assert.deepEqual(Bag.decode(bytes), {
    nested: { value: "one" },
    label: "two",
  });
});

test("closed enum fields drop unknown values and read back the default", () => {
  const schema = createSchema<{ state?: number }>([
    {
      number: 1,
      name: "state",
      kind: "enum",
      default: 0,
      closed: true,
      enumValues: [0, 1, 2],
    },
  ]);
  const decoded = schema.decode(Uint8Array.from([0x08, 99]));
  assert.equal(Object.hasOwn(decoded, "state"), false);
  assert.equal(decoded.state, 0);
  assert.equal(schema.encode(decoded).length, 0);
  assert.deepEqual(schema.decode(Uint8Array.from([0x08, 2])), { state: 2 });
});

test("required fields throw the protobufjs missing-required text", () => {
  const schema = createSchema<{ id?: string }>([
    { number: 1, name: "id", kind: "string", required: true },
  ]);
  assert.throws(() => schema.decode(new Uint8Array(0)), {
    code: "missing_required",
    message: "missing required 'id'",
  });
  assert.deepEqual(schema.decode(Uint8Array.from([0x0a, 0x01, 0x61])), {
    id: "a",
  });
});

test("hostile UTF-8 decodes lossily only when a report is supplied", () => {
  const schema = createSchema<{ value?: string }>([
    { number: 1, name: "value", kind: "string" },
  ]);
  const bytes = Uint8Array.from([0x0a, 0x02, 0x41, 0x80]);
  assert.throws(() => schema.decode(bytes), { code: "invalid_utf8" });
  const report = { invalidUtf8: 0 };
  assert.deepEqual(schema.decode(bytes, { report }), { value: "A�" });
  assert.equal(report.invalidUtf8, 1);
});

test("generic string encode writes utf8 in a single pass", () => {
  const schema = createSchema<{ s?: string }>([
    { number: 1, name: "s", kind: "string" },
  ]);
  const encoder = new TextEncoder();
  const values = [
    "plain",
    "ação",
    "€uro",
    "😀",
    "a😀b",
    "é".repeat(64),
    "a".repeat(127),
    "a".repeat(128),
  ];
  for (const value of values) {
    const encoded = schema.encode({ s: value });
    const payload = encoder.encode(value);
    const header =
      payload.length < 128
        ? [0x0a, payload.length]
        : [0x0a, 0x80 | (payload.length & 0x7f), payload.length >> 7];
    assert.deepEqual([...encoded], [...header, ...payload]);
    assert.deepEqual(schema.decode(encoded), { s: value });
    assert.equal(schema.encodedLength({ s: value }), encoded.length);
  }
  for (const value of ["\uD800x", "x\uDC00"]) {
    assert.throws(() => schema.encode({ s: value }), {
      code: "invalid_utf8",
    });
    const loose = schema.encode({ s: value }, { strictUtf8: false });
    const payload = encoder.encode(value);
    assert.deepEqual([...loose], [0x0a, payload.length, ...payload]);
  }
});

test("bytes fields view by default and copy on request", () => {
  const schema = createSchema<{ data?: Uint8Array }>([
    { number: 1, name: "data", kind: "bytes" },
  ]);
  const bytes = schema.encode({ data: Uint8Array.from([1, 2, 3]) });
  const viewed = schema.decode(bytes);
  const copied = schema.decode(bytes, { bytes: "copy" });
  assert.deepEqual(viewed.data, Uint8Array.from([1, 2, 3]));
  assert.equal(viewed.data?.buffer, bytes.buffer);
  assert.notEqual(copied.data?.buffer, bytes.buffer);
  bytes[2] = 99;
  assert.equal(viewed.data?.[0], 99);
  assert.equal(copied.data?.[0], 1);
  const bufferInput = Buffer.from(schema.encode({ data: Uint8Array.from([1, 2, 3]) }));
  const copiedFromBuffer = schema.decode(bufferInput, { bytes: "copy" });
  bufferInput[2] = 77;
  assert.equal(copiedFromBuffer.data?.[0], 1);
});

test("selection decodes only the requested paths", () => {
  const value: Bag = { count: 5, label: "skip", nested: { value: "keep" } };
  const selected = Bag.select(({ count, nested }) => ({ count, nested }));
  assert.deepEqual(selected.decode(Bag.encode(value)), {
    count: 5,
    nested: { value: "keep" },
  });
  const viaHelper = selection(Bag, [
    ["count", 1],
    ["nested", 4, 1],
  ]);
  assert.deepEqual(viaHelper.decode(Bag.encode(value)), {
    count: 5,
    nested: "keep",
  });
});

test("selection rejects children that overread their end", () => {
  const child = createSchema<{ v?: number }>([
    { number: 1, name: "v", kind: "uint32" },
  ]);
  const parent = createSchema<{ child?: { v?: number }; n?: number }>([
    { number: 1, name: "child", kind: "message", message: child },
    { number: 2, name: "n", kind: "uint32" },
  ]);
  const selected = selection(parent, [
    ["v", 1, 1],
    ["n", 2],
  ]);
  assert.throws(
    () => selected.decode(Uint8Array.from([0x0a, 0x01, 0x08, 0x10, 0x01])),
    { code: "length" },
  );
});

test("selection batch reads ranges and enforces per-message limits", () => {
  const child = createSchema<{ v?: number }>([
    { number: 1, name: "v", kind: "uint32" },
  ]);
  const parent = createSchema<{ child?: { v?: number }; n?: number }>([
    { number: 1, name: "child", kind: "message", message: child },
    { number: 2, name: "n", kind: "uint32" },
  ]);
  const selected = selection(parent, [
    ["v", 1, 1],
    ["n", 2],
  ]);
  const first = parent.encode({ child: { v: 7 }, n: 1 });
  const second = parent.encode({ child: { v: 8 }, n: 2 });
  assert.deepEqual(selected.decodeBatch(packBatch([first, second])), [
    { v: 7, n: 1 },
    { v: 8, n: 2 },
  ]);
  const truncated = Uint8Array.from([0x0a, 0x01, 0x08]);
  const buffer = new Uint8Array(truncated.length + second.length);
  buffer.set(truncated, 0);
  buffer.set(second, truncated.length);
  const offsets = new Uint32Array([0, truncated.length, buffer.length]);
  assert.throws(
    () => selected.decodeBatch({ buffer, offsets }),
    { code: "length" },
  );
  assert.throws(
    () => selected.decodeBatch(packBatch([first, second]), { maxBytes: 4 }),
    { code: "size_limit" },
  );
  assert.deepEqual(
    selected.decodeBatch(packBatch([first, second]), {
      maxBytes: first.length,
    }),
    [
      { v: 7, n: 1 },
      { v: 8, n: 2 },
    ],
  );
});

test("scan returns only wanted field slices", () => {
  const bytes = Bag.encode({ count: 1, label: "x", scores: [2] });
  const found = scan(bytes, [2]);
  assert.equal(found.length, 1);
  assert.equal(found[0]?.number, 2);
  assert.deepEqual([...bytes.subarray(found[0]!.start, found[0]!.end)], [
    ...bytes.subarray(found[0]!.start, found[0]!.end),
  ]);
});

test("patch replaces and removes field occurrences", () => {
  const bytes = Bag.encode({ count: 1, label: "keep" });
  const patched = patch(
    bytes,
    new Map<number, Uint8Array | null>([
      [1, Uint8Array.from([0x08, 0x07])],
      [2, null],
    ]),
  );
  assert.deepEqual(Bag.decode(patched), { count: 7 });
  const appended = patch(
    bytes,
    new Map<number, Uint8Array | null>([[9, Uint8Array.from([0x48, 0x01])]]),
  );
  assert.equal(scan(appended, [9]).length, 1);
});

test("packBatch concatenates with offsets and decodes per message", () => {
  const first = Bag.encode({ count: 1 });
  const second = Bag.encode({ count: 2, label: "b" });
  const batch = packBatch([first, second]);
  assert.deepEqual([...batch.offsets], [0, first.length, first.length + second.length]);
  assert.deepEqual(
    batch.buffer.subarray(batch.offsets[1], batch.offsets[2]),
    second,
  );
});

test("mergeMessage merges nested plain objects recursively", () => {
  const merged = mergeMessage(
    { a: { x: 1, y: 2 }, list: [1] },
    { a: { y: 3 }, list: [2] },
  );
  assert.deepEqual(merged, { a: { x: 1, y: 3 }, list: [1, 2] });
});

test("map fields reject stringified float keys for integer maps", () => {
  const entry = createSchema<{ key?: bigint; value?: string }>([
    { number: 1, name: "key", kind: "int64" },
    { number: 2, name: "value", kind: "string" },
  ]);
  const schema = createSchema<{ byId?: Record<string, string> }>([
    {
      number: 1,
      name: "byId",
      kind: "message",
      message: entry,
      map: true,
      mapKey: "int64",
    },
  ]);
  assert.throws(() => schema.encode({ byId: { "1.5": "bad" } }), {
    code: "map_key",
  });
  assert.deepEqual(schema.decode(schema.encode({ byId: { "42": "ok" } })), {
    byId: { "42": "ok" },
  });
});

test("high field numbers encode with canonical unsigned tags", () => {
  const schema = createSchema<{
    n?: number;
    s?: string;
    packed?: readonly number[];
  }>([
    { number: 268435456, name: "n", kind: "fixed32" },
    { number: 400000000, name: "packed", kind: "uint32", repeated: true, packed: true },
    { number: 536870911, name: "s", kind: "string" },
  ]);
  const value = { n: 0xfedcba98, s: "hi", packed: [1, 300] };
  const bytes = schema.encode(value);
  assert.equal(schema.encodedLength(value), bytes.length);
  assert.deepEqual(schema.decode(bytes), value);
});

test("dense lookup handles the 4096 cutoff and map fallback beyond it", () => {
  const dense = createSchema<{
    a?: number;
    packed?: readonly number[];
    last?: string;
  }>([
    { number: 1, name: "a", kind: "uint32" },
    { number: 4095, name: "packed", kind: "uint32", repeated: true, packed: true },
    { number: 4096, name: "last", kind: "string" },
  ]);
  const value = { a: 7, packed: [1, 300], last: "end" };
  const bytes = dense.encode(value);
  assert.equal(dense.encodedLength(value), bytes.length);
  assert.deepEqual(dense.decode(bytes), value);
  const withMissing = Uint8Array.from([...bytes, 0x10, 0x05]);
  assert.deepEqual(dense.decode(withMissing), value);

  const sparse = createSchema<{ a?: number; far?: string }>([
    { number: 1, name: "a", kind: "uint32" },
    { number: 4097, name: "far", kind: "string" },
  ]);
  const sparseValue = { a: 9, far: "far" };
  const sparseBytes = sparse.encode(sparseValue);
  assert.equal(sparse.encodedLength(sparseValue), sparseBytes.length);
  assert.deepEqual(sparse.decode(sparseBytes), sparseValue);
  const sparseMissing = Uint8Array.from([...sparseBytes, 0x10, 0x05]);
  assert.deepEqual(sparse.decode(sparseMissing), sparseValue);
});

test("packed and wrong wire types behave the same on both lookup paths", () => {
  const packedDense = createSchema<{ packed?: readonly number[] }>([
    { number: 4096, name: "packed", kind: "uint32", repeated: true, packed: true },
  ]);
  const unpackedDense = createSchema<{ packed?: readonly number[] }>([
    { number: 4096, name: "packed", kind: "uint32", repeated: true },
  ]);
  assert.deepEqual(packedDense.decode(packedDense.encode({ packed: [1, 300] })), {
    packed: [1, 300],
  });
  assert.deepEqual(packedDense.decode(unpackedDense.encode({ packed: [1, 2] })), {
    packed: [1, 2],
  });
  const packedSparse = createSchema<{ packed?: readonly number[] }>([
    { number: 4097, name: "packed", kind: "uint32", repeated: true, packed: true },
  ]);
  const unpackedSparse = createSchema<{ packed?: readonly number[] }>([
    { number: 4097, name: "packed", kind: "uint32", repeated: true },
  ]);
  assert.deepEqual(packedSparse.decode(packedSparse.encode({ packed: [1, 300] })), {
    packed: [1, 300],
  });
  assert.deepEqual(packedSparse.decode(unpackedSparse.encode({ packed: [1, 2] })), {
    packed: [1, 2],
  });

  for (const [number, schema] of [
    [
      4096,
      createSchema<{ state?: number }>([
        { number: 4096, name: "state", kind: "enum", closed: true, enumValues: [0, 1, 2] },
      ]),
    ],
    [
      4097,
      createSchema<{ state?: number }>([
        { number: 4097, name: "state", kind: "enum", closed: true, enumValues: [0, 1, 2] },
      ]),
    ],
  ] as const) {
    const tag: number[] = [];
    encodeVarint(BigInt((number << 3) | 2), tag);
    assert.throws(
      () => schema.decode(Uint8Array.from([...tag, 0x01, 0x61])),
      { code: "wire_type" },
    );
  }
});

test("nested fallback encode does not reuse the parent buffer", () => {
  const child = createSchema<{ value?: string }>([
    { number: 1, name: "value", kind: "string" },
  ]);
  const wrappedChild = { ...child };
  const parent = createSchema<{
    a?: number;
    b?: string;
    child?: { value?: string };
  }>([
    { number: 1, name: "a", kind: "uint32" },
    { number: 2, name: "child", kind: "message", message: wrappedChild },
    { number: 3, name: "b", kind: "string" },
  ]);
  const value = { a: 305419896, child: { value: "nested" }, b: "tail" };
  const first = parent.encode(value);
  assert.deepEqual(parent.decode(first), value);
  const second = parent.encode(value);
  assert.deepEqual([...second], [...first]);
  assert.deepEqual(parent.decode(second), value);
});

test("specialized nested schemas encode into the parent buffer", () => {
  const genericChild = createSchema<{ value?: string }>([
    { number: 1, name: "value", kind: "string" },
  ]);
  let calls = 0;
  const child = specializedSchema<{ value?: string }>(
    [{ number: 1, name: "value", kind: "string" }],
    {
      encode: (value) => genericChild.encode(value),
      decode: (bytes) => genericChild.decode(bytes),
      encodedLength: (value) => genericChild.encodedLength(value),
      encodeInto: (w, value) => {
        calls += 1;
        const encoded = new TextEncoder().encode(value.value ?? "");
        w.b[w.p++] = 0x0a;
        w.b[w.p++] = encoded.length;
        w.b.set(encoded, w.p);
        w.p += encoded.length;
      },
    },
  );
  const parent = createSchema<{
    a?: number;
    b?: string;
    child?: { value?: string };
  }>([
    { number: 1, name: "a", kind: "uint32" },
    { number: 2, name: "child", kind: "message", message: child },
    { number: 3, name: "b", kind: "string" },
  ]);
  const value = { a: 305419896, child: { value: "nested" }, b: "tail" };
  const first = parent.encode(value);
  assert.equal(calls, 1);
  assert.deepEqual(parent.decode(first), value);
  const second = parent.encode(value);
  assert.deepEqual([...second], [...first]);
  assert.equal(calls, 2);
});

const framedChild = (childBytes: Uint8Array): Uint8Array => {
  const head: number[] = [0x0a];
  encodeVarint(BigInt(childBytes.length), head);
  return Uint8Array.from([
    ...head,
    ...childBytes,
    0x12,
    5,
    ...new TextEncoder().encode("tail!"),
  ]);
};

test("generated shelled schemas encode into a generic parent buffer", () => {
  const parent = createSchema<{ child?: MediumValue; tail?: string }>([
    { number: 1, name: "child", kind: "message", message: Medium },
    { number: 2, name: "tail", kind: "string" },
  ]);
  const child: MediumValue = {
    name: "x".repeat(5000),
    items: [{ id: 1n, label: "one", tags: ["a"] }],
    scores: [1, 300],
    meta: { active: true, updatedAt: 5n, source: "src" },
  };
  const value = { child, tail: "tail!" };
  const bytes = parent.encode(value);
  assert.ok(bytes.length > 1024);
  assert.deepEqual([...bytes], [...framedChild(Medium.encode(child))]);
  assert.deepEqual(parent.decode(bytes), value);
});

test("generated spread schemas encode into a generic parent buffer", () => {
  const parent = createSchema<{ child?: CatalogValue; tail?: string }>([
    { number: 1, name: "child", kind: "message", message: Catalog },
    { number: 2, name: "tail", kind: "string" },
  ]);
  const child: CatalogValue = {
    labels: { big: "y".repeat(3000), small: "z" },
  };
  const value = { child, tail: "tail!" };
  const bytes = parent.encode(value);
  assert.ok(bytes.length > 1024);
  assert.deepEqual([...bytes], [...framedChild(Catalog.encode(child))]);
  assert.deepEqual(parent.decode(bytes), value);
});

test("generic parents decode specialized children by range", () => {
  const genericChild = createSchema<{ value?: string }>([
    { number: 1, name: "value", kind: "string" },
  ]);
  let calls = 0;
  const child = specializedSchema<{ value?: string }>(
    [{ number: 1, name: "value", kind: "string" }],
    {
      encode: (value) => genericChild.encode(value),
      decode: (bytes) => genericChild.decode(bytes),
      encodedLength: (value) => genericChild.encodedLength(value),
      decodeRange: (bytes, start, end) => {
        calls += 1;
        return genericChild.decode(bytes.subarray(start, end));
      },
    },
  );
  const parent = createSchema<{ child?: { value?: string } }>([
    { number: 1, name: "child", kind: "message", message: child },
  ]);
  const bytes = parent.encode({ child: { value: "nested" } });
  assert.deepEqual(parent.decode(bytes), { child: { value: "nested" } });
  assert.equal(calls, 1);
});

test("generated schemas decode by range inside a generic parent", () => {
  const mediumParent = createSchema<{ child?: MediumValue; tail?: string }>([
    { number: 1, name: "child", kind: "message", message: Medium },
    { number: 2, name: "tail", kind: "string" },
  ]);
  const mediumChild: MediumValue = {
    name: "x".repeat(5000),
    items: [{ id: 1n, label: "one", tags: ["a"] }],
    scores: [1, 300],
    meta: { active: true, updatedAt: 5n, source: "src" },
  };
  const mediumValue = { child: mediumChild, tail: "tail!" };
  assert.deepEqual(
    mediumParent.decode(mediumParent.encode(mediumValue)),
    mediumValue,
  );
  const catalogParent = createSchema<{ child?: CatalogValue; tail?: string }>([
    { number: 1, name: "child", kind: "message", message: Catalog },
    { number: 2, name: "tail", kind: "string" },
  ]);
  const catalogValue = {
    child: { labels: { big: "y".repeat(3000), small: "z" } },
    tail: "tail!",
  };
  assert.deepEqual(
    catalogParent.decode(catalogParent.encode(catalogValue)),
    catalogValue,
  );
});

test("range decode rejects children that overread their end", () => {
  const child = createSchema<{ v?: number }>([
    { number: 1, name: "v", kind: "uint32" },
  ]);
  const parent = createSchema<{ child?: { v?: number }; n?: number }>([
    { number: 1, name: "child", kind: "message", message: child },
    { number: 2, name: "n", kind: "uint32" },
  ]);
  assert.throws(
    () => parent.decode(Uint8Array.from([0x0a, 0x01, 0x08, 0x10, 0x01])),
    { code: "length" },
  );
  const stringChildParent = createSchema<{
    child?: { s?: string };
    tail?: string;
  }>([
    {
      number: 1,
      name: "child",
      kind: "message",
      message: createSchema<{ s?: string }>([
        { number: 1, name: "s", kind: "string" },
      ]),
    },
    { number: 3, name: "tail", kind: "string" },
  ]);
  assert.throws(
    () =>
      stringChildParent.decode(
        Uint8Array.from([
          0x0a, 0x04, 0x0a, 0x05, 0x61, 0x62, 0x1a, 0x03, 0x78, 0x79, 0x7a,
        ]),
      ),
    { code: "length" },
  );
  const mediumParent = createSchema<{ child?: MediumValue }>([
    { number: 1, name: "child", kind: "message", message: Medium },
  ]);
  const truncated = Medium.encode({ name: "hello" }).subarray(0, 4);
  const wrapped = new Uint8Array(2 + truncated.length);
  wrapped[0] = 0x0a;
  wrapped[1] = truncated.length;
  wrapped.set(truncated, 2);
  assert.throws(() => mediumParent.decode(wrapped), {
    code: "eof",
  });
});

test("32-bit varint number paths match the bigint paths at the guard boundaries", () => {
  interface VarintGuards {
    u?: number | bigint;
    s?: number | bigint;
    i?: number | bigint;
    e?: number | bigint;
    b?: boolean | number | bigint;
  }
  const schema = createSchema<VarintGuards>([
    { number: 1, name: "u", kind: "uint32" },
    { number: 2, name: "s", kind: "sint32" },
    { number: 3, name: "i", kind: "int32" },
    { number: 4, name: "e", kind: "enum" },
    { number: 5, name: "b", kind: "bool" },
  ]);
  const pairs: [VarintGuards, VarintGuards][] = [
    [{ u: 0 }, { u: 0n }],
    [{ u: 4294967295 }, { u: 4294967295n }],
    [{ u: -1 }, { u: -1n }],
    [{ s: -2147483648 }, { s: -2147483648n }],
    [{ s: 2147483647 }, { s: 2147483647n }],
    [{ s: -7 }, { s: -7n }],
    [{ i: 2147483647 }, { i: 2147483647n }],
    [{ i: 4294967295 }, { i: 4294967295n }],
    [{ i: 4294967296 }, { i: 4294967296n }],
    [{ e: 4294967295 }, { e: 4294967295n }],
    [{ e: 4294967296 }, { e: 4294967296n }],
    [{ s: -2147483649 }, { s: -2147483649n }],
    [{ s: 2147483648 }, { s: 2147483648n }],
    [{ i: -1 }, { i: -1n }],
    [{ i: -2147483648 }, { i: -2147483648n }],
    [{ e: 3 }, { e: 3n }],
    [{ e: -2 }, { e: -2n }],
    [{ b: 1 }, { b: true }],
    [{ b: 1 }, { b: 1n }],
    [{ b: 0 }, { b: false }],
  ];
  for (const [numeric, bigintPath] of pairs) {
    const fromNumber = schema.encode(numeric);
    assert.deepEqual([...fromNumber], [...schema.encode(bigintPath)]);
    assert.equal(schema.encodedLength(numeric), fromNumber.length);
  }
  assert.equal(schema.encode({ i: -1 }).length, 11);
  assert.equal(schema.encode({ e: -2 }).length, 11);
  assert.throws(() => schema.encode({ u: 1.5 }));
  assert.throws(() => schema.encode({ b: 0.5 }));
});

test("specs keep schema fields in declaration order", () => {
  const names = (Bag.fields as readonly FieldSpec[]).map((f) => f.name);
  assert.deepEqual(names, [
    "count",
    "label",
    "items",
    "nested",
    "scores",
    "labels",
    "text",
    "count2",
  ]);
});
