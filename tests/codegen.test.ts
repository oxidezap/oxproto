import { strict as assert } from "node:assert";
import { execFileSync } from "node:child_process";
import { test } from "node:test";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import * as protobuf from "protobufjs";
import { createSchema, type FieldSpec, type Schema } from "../packages/proto/src/index.ts";
import {
  Medium,
  type Medium as MediumValue,
} from "../packages/benchmark-fixtures/generated/bench.ts";
import type { Scalars as ScalarsValue } from "./generated/codegen/specialized.ts";

rmSync(".cache/codegen", { recursive: true, force: true });
rmSync(".cache/codegen-src", { recursive: true, force: true });
mkdirSync(".cache/codegen-src", { recursive: true });
writeFileSync(
  ".cache/codegen-src/collision.proto",
  `syntax = "proto3";

message HolderValue {
  string value = 1;
}

message Holder {
  HolderValue value = 1;
  int64 tag = 2;
  string length = 3;
  int64 state = 4;
  repeated int64 values = 5;
  repeated uint32 counts = 6;
  repeated bool flags = 7;
  bool entry = 8;
  string note = 9;
}

message Keyword {
  string value = 1;
  map<string, string> attrs = 2;
}
`,
);
writeFileSync(
  ".cache/codegen-src/defaults.proto",
  `syntax = "proto2";

message Account {
  optional int32 account_type = 1 [default = 4];
  optional int32 retries = 2 [default = 3];
  optional bool active = 3 [default = true];
  optional string label = 4 [default = "shipped"];
  optional int64 quota = 5 [default = -1];
  optional double ratio = 6 [default = 0.5];
  optional int32 plain = 7;
}
`,
);
execFileSync("cargo", ["build", "-p", "protoc-gen-oxproto"], {
  stdio: "inherit",
});
execFileSync(
  "protoc",
  [
    "-I",
    ".cache/codegen-src",
    "--plugin=protoc-gen-oxproto=target/debug/protoc-gen-oxproto",
    "--oxproto_out=.cache/codegen-src",
    "collision.proto",
    "defaults.proto",
  ],
  { stdio: "inherit" },
);
execFileSync(
  "./node_modules/.bin/tsc",
  [
    "--outDir",
    ".cache/codegen",
    "--rootDir",
    "tests/generated",
    "--module",
    "NodeNext",
    "--moduleResolution",
    "NodeNext",
    "--target",
    "ES2022",
    "--strict",
    "--skipLibCheck",
    "--rewriteRelativeImportExtensions",
    "true",
    "--declaration",
    "false",
    "tests/generated/codegen/common.ts",
    "tests/generated/codegen/consumer.ts",
    "tests/generated/codegen/specialized.ts",
  ],
  { stdio: "inherit" },
);
execFileSync(
  "./node_modules/.bin/tsc",
  [
    "--outDir",
    ".cache/codegen/codegen",
    "--rootDir",
    ".cache/codegen-src",
    "--module",
    "NodeNext",
    "--moduleResolution",
    "NodeNext",
    "--target",
    "ES2022",
    "--strict",
    "--skipLibCheck",
    "--rewriteRelativeImportExtensions",
    "true",
    "--declaration",
    "false",
    ".cache/codegen-src/collision.ts",
    ".cache/codegen-src/defaults.ts",
  ],
  { stdio: "inherit" },
);
const load = (path: string) => import(path);
const { Container_Status } = await load("../.cache/codegen/codegen/common.js");
const { Consumer, Consumer_IndexedEntry } = await load(
  "../.cache/codegen/codegen/consumer.js",
);
const { Scalars, decodeScalars, encodeScalars, encodedLengthScalars } =
  await load("../.cache/codegen/codegen/specialized.js");
const { Keyword, Holder } = await load(
  "../.cache/codegen/codegen/collision.js",
);
const { Account } = await load("../.cache/codegen/codegen/defaults.js");
const specialized = Scalars as Schema<ScalarsValue>;

test("protoc-generated schemas resolve imported nested symbols and optional fields", () => {
  const value = {
    nested: { id: "nested" },
    status: Container_Status.STATUS_READY,
    indexed: { "9007199254740993": { id: "large" } },
    nickname: "present",
    local: { id: "local" },
  };
  assert.deepEqual(Consumer.decode(Consumer.encode(value)), value);
});

test("protoc-generated maps reject lossy key syntax", () => {
  assert.throws(() => Consumer.encode({ indexed: { "1.5": { id: "bad" } } }));
});

test("protoc-generated maps use the protobuf default for an omitted key", () => {
  const entry = Consumer_IndexedEntry.encode({ value: { id: "default" } });
  const bytes = Uint8Array.from([0x1a, entry.length, ...entry]);
  assert.deepEqual(Consumer.decode(bytes).indexed, { "0": { id: "default" } });
});

test("specialized generated scalar encoders match generic and protobufjs", () => {
  const value = { id: 9007199254740993n, name: "ação", note: "field twenty" };
  const generic = createSchema<typeof value>([
    { number: 1, name: "id", kind: "uint64" },
    { number: 2, name: "name", kind: "string" },
    { number: 20, name: "note", kind: "string" },
  ]);
  const proto = new protobuf.Type("Scalars")
    .add(new protobuf.Field("id", 1, "uint64"))
    .add(new protobuf.Field("name", 2, "string"))
    .add(new protobuf.Field("note", 20, "string"));
  const generated = specialized.encode(value);
  const reference = Uint8Array.from(
    proto.encode(proto.create({ ...value, id: value.id.toString() })).finish(),
  );

  assert.deepEqual(generated, generic.encode(value));
  assert.deepEqual(generated, reference);
  assert.equal(specialized.encodedLength(value), generated.length);
  assert.deepEqual(encodeScalars(value), generated);
  assert.equal(encodedLengthScalars(value), generated.length);
  assert.deepEqual(specialized.decode(generated), value);
  assert.deepEqual(decodeScalars(generated), value);
});

test("specialized public schemas retain selection decoding", () => {
  const value = { id: 42n, name: "ignored", note: "kept" };
  const selected = specialized.select(({ id, note }) => ({ id, note }));
  assert.deepEqual(selected.decode(specialized.encode(value)), {
    id: value.id,
    note: value.note,
  });
});

test("specialized encoders preserve UTF-8 byte semantics", () => {
  const encoder = new TextEncoder();
  for (const name of ["ascii", "ação", "😀"]) {
    const encoded = specialized.encode({ name });
    assert.deepEqual(
      encoded,
      Uint8Array.from([
        0x12,
        encoder.encode(name).length,
        ...encoder.encode(name),
      ]),
    );
  }
  assert.throws(() => specialized.encode({ name: "\ud800" }), {
    code: "invalid_utf8",
    message: "unpaired surrogate in name",
  });
  const replacement = encoder.encode("\ud800");
  assert.deepEqual(
    specialized.encode({ name: "\ud800" }, { strictUtf8: false }),
    Uint8Array.from([0x12, replacement.length, ...replacement]),
  );
});

test("generated Medium matches generic and protobufjs with nested repeated fields", () => {
  const value: MediumValue = {
    name: "medium",
    items: [
      { id: 1n, label: "first", tags: ["one", "two"] },
      { id: 9007199254740993n, label: "ação" },
    ],
    scores: [0, 1, 127, 128, 0xffffffff],
    meta: { active: true, updatedAt: 1_725_000_000n, source: "test" },
  };
  const proto = protobuf
    .loadSync("benches/fixtures/bench.proto")
    .lookupType("Medium");
  const genericItem = createSchema<NonNullable<MediumValue["items"]>[number]>([
    { number: 1, name: "id", kind: "uint64" },
    { number: 2, name: "label", kind: "string" },
    { number: 3, name: "tags", kind: "string", repeated: true },
  ]);
  const genericMeta = createSchema<NonNullable<MediumValue["meta"]>>([
    { number: 1, name: "active", kind: "bool" },
    { number: 2, name: "updatedAt", kind: "uint64" },
    { number: 3, name: "source", kind: "string" },
  ]);
  const generic = createSchema<MediumValue>([
    { number: 1, name: "name", kind: "string" },
    {
      number: 2,
      name: "items",
      kind: "message",
      message: genericItem,
      repeated: true,
    },
    { number: 3, name: "scores", kind: "uint32", repeated: true, packed: true },
    { number: 4, name: "meta", kind: "message", message: genericMeta },
  ]);
  const generated = Medium.encode(value);
  const reference = Uint8Array.from(
    proto
      .encode(
        proto.create({
          ...value,
          items: value.items?.map((entry) => ({
            ...entry,
            id: entry.id?.toString(),
          })),
          meta: value.meta && {
            ...value.meta,
            updatedAt: value.meta.updatedAt?.toString(),
          },
        }),
      )
      .finish(),
  );

  assert.deepEqual(generated, generic.encode(value));
  assert.deepEqual(generated, reference);
  assert.equal(Medium.encodedLength(value), generated.length);
  assert.deepEqual(Medium.decode(generated), value);
  assert.deepEqual(Medium.decode(reference), value);
});

test("generated Medium sizes and writes mixed UTF-8 nested strings", () => {
  const value = { name: "ação😀", items: [{ id: 128n, label: "中文", tags: ["", "ASCII", "é", "😀"] }], meta: { source: "混合" } };
  const bytes = Medium.encode(value);
  assert.equal(Medium.encodedLength(value), bytes.length);
  assert.deepEqual(Medium.decode(bytes), value);
});

test("generated Medium keeps explicitly present defaults on the wire", () => {
  const cases: { value: MediumValue; canonical: MediumValue }[] = [
    { value: {}, canonical: {} },
    { value: { name: "" }, canonical: { name: "" } },
    { value: { items: [{ id: 0n }] }, canonical: { items: [{ id: 0n }] } },
    {
      value: { meta: { active: false, updatedAt: 0n, source: "" } },
      canonical: { meta: { active: false, updatedAt: 0n, source: "" } },
    },
    {
      value: { name: "full", items: [{ id: 1n, label: "label", tags: [""] }], scores: [0], meta: { active: false, updatedAt: 0n, source: "" } },
      canonical: { name: "full", items: [{ id: 1n, label: "label", tags: [""] }], scores: [0], meta: { active: false, updatedAt: 0n, source: "" } },
    },
  ];
  for (const { value, canonical } of cases) {
    const bytes = Medium.encode(value);
    assert.equal(bytes.length, Medium.encodedLength(value));
    assert.deepEqual(Medium.decode(bytes), canonical);
  }
});

test("generated Medium length cache tracks empty and multibyte nested values", () => {
  for (const count of [0, 1, 12, 40]) {
    const value = {
      name: "😀".repeat(count),
      items: Array.from({ length: count }, (_, index) => ({
        id: BigInt(index), label: index % 2 ? "" : "é".repeat(70), tags: ["", "中文", "a".repeat(index)],
      })),
      scores: Array.from({ length: count }, (_, index) => index * 128),
      meta: { active: false, source: "", updatedAt: 0n },
    };
    const bytes = Medium.encode(value);
    assert.equal(bytes.length, Medium.encodedLength(value));
    const decoded = Medium.decode(bytes);
    const expected = {
      name: value.name,
      ...(count === 0 ? {} : { items: value.items, scores: value.scores }),
      meta: value.meta,
    };
    assert.deepEqual(decoded, expected);
  }
});

test("generated numeric writers match the generic codec at every varint size boundary", () => {
  const generic = createSchema<MediumValue>([
    { number: 1, name: "name", kind: "string" },
    {
      number: 2,
      name: "items",
      kind: "message",
      message: createSchema([
        { number: 1, name: "id", kind: "uint64" },
        { number: 2, name: "label", kind: "string" },
        { number: 3, name: "tags", kind: "string", repeated: true },
      ]),
      repeated: true,
    },
    { number: 3, name: "scores", kind: "uint32", repeated: true, packed: true },
    {
      number: 4,
      name: "meta",
      kind: "message",
      message: createSchema([
        { number: 1, name: "active", kind: "bool" },
        { number: 2, name: "updatedAt", kind: "uint64" },
        { number: 3, name: "source", kind: "string" },
      ]),
    },
  ]);
  const ids = new Set([0n, 4294967295n, 4294967296n, (1n << 64n) - 1n]);
  for (let bit = 7n; bit < 64n; bit += 7n) {
    ids.add((1n << bit) - 1n);
    ids.add(1n << bit);
  }
  const scores = [0, 127, 128, 16383, 16384, 2097151, 2097152, 268435455, 268435456, 2147483648, 4294967295];
  const value = { items: [...ids].map(id => ({ id })), scores };
  const encoded = Medium.encode(value);
  assert.deepEqual(encoded, generic.encode(value));
  assert.equal(Medium.encodedLength(value), encoded.length);
  const canonical = {
    items: [...ids].map(id => ({ id })),
    scores,
  };
  assert.deepEqual(Medium.decode(encoded), canonical);
  const proto = protobuf.loadSync("benches/fixtures/bench.proto").lookupType("Medium");
  const pbDecoded = proto.decode(encoded) as { items?: { id?: unknown }[] };
  assert.deepEqual(
    pbDecoded.items?.map((item) => String(item.id ?? 0)),
    [...ids].map((id) => id.toString()),
  );
});

test("generated Medium reads packed uint32 values without bigint conversion", () => {
  const values = [0, 127, 128, 16_383, 16_384, 0xffffffff];
  const packed = Medium.encode({ scores: values });
  const unpacked = Uint8Array.from([
    24, 0,
    24, 127,
    24, 128, 1,
    24, 255, 127,
    24, 128, 128, 1,
    24, 255, 255, 255, 255, 15,
  ]);

  assert.deepEqual(Medium.decode(packed), { scores: values });
  assert.deepEqual(Medium.decode(unpacked), { scores: values });
  assert.throws(() => Medium.decode(Uint8Array.from([26, 1, 128])), {
    code: "eof",
  });
  assert.throws(() => Medium.decode(Uint8Array.from([26, 5, 128, 128, 128, 128, 16])), {
    code: "varint_overflow",
  });
});

test("generated collision fields survive shadowing temporaries", () => {
  const value = {
    value: { value: "nested" },
    tag: 300n,
    length: "sized",
    state: 9007199254740993n,
    values: [0n, 127n, 128n, 9007199254740993n],
    counts: [0, 128, 0xffffffff],
    flags: [true, false, true],
    entry: true,
    note: "ação".repeat(100),
  };
  const bytes = Holder.encode(value);
  assert.equal(Holder.encodedLength(value), bytes.length);
  assert.deepEqual(Holder.decode(bytes), value);
  const generic = createSchema<typeof value>(Holder.fields);
  assert.deepEqual(generic.decode(bytes), value);
  assert.deepEqual(Holder.decode(generic.encode(value)), value);
});

test("generated Holder merges a repeated singular message", () => {
  const first = Holder.encode({ value: { value: "one" }, tag: 1n });
  const second = Holder.encode({ length: "two" });
  const holder = Holder.decode(Uint8Array.from([...first, ...second]));
  assert.deepEqual(holder.value, { value: "one" });
  assert.equal(holder.tag, 1n);
  assert.equal(holder.length, "two");
  const merged = Holder.decode(
    Uint8Array.from([
      ...Holder.encode({ value: { value: "solo" } }),
      ...Holder.encode({ value: { value: "ignored" } }),
    ]),
  );
  assert.deepEqual(merged.value, { value: "ignored" });
});

test("generated Holder reads packed and unpacked repeated scalars", () => {
  const packed = Holder.encode({ values: [1n, 2n], counts: [3, 4], flags: [true] });
  assert.deepEqual(Holder.decode(packed).values, [1n, 2n]);
  assert.deepEqual(Holder.decode(packed).counts, [3, 4]);
  assert.deepEqual(Holder.decode(packed).flags, [true]);
  const unpacked = Uint8Array.from([
    40, 1, 40, 2,
    48, 3, 48, 4,
    56, 1,
  ]);
  const decoded = Holder.decode(unpacked);
  assert.deepEqual(decoded.values, [1n, 2n]);
  assert.deepEqual(decoded.counts, [3, 4]);
  assert.deepEqual(decoded.flags, [true]);
});

test("generated Account exposes proto2 defaults without materializing them", () => {
  const fields = Object.fromEntries(
    (Account.fields as readonly FieldSpec[]).map((field) => [
      field.name,
      field.default,
    ]),
  );
  assert.deepEqual(fields, {
    accountType: 4,
    retries: 3,
    active: true,
    label: "shipped",
    quota: -1n,
    ratio: 0.5,
    plain: undefined,
  });
  assert.deepEqual(Account.decode(new Uint8Array(0)), {});
  assert.deepEqual(Account.decode(Account.encode({})), {});
  const roundtrip = {
    accountType: 4,
    retries: 3,
    active: true,
    label: "shipped",
    quota: -1n,
    ratio: 0.5,
  };
  assert.deepEqual(Account.decode(Account.encode(roundtrip)), roundtrip);
});

test("generated Medium keeps sparse present defaults on the wire", () => {
  const value: MediumValue = {
    name: "",
    items: [{}, { id: 0n, label: "", tags: [] }],
    scores: [],
    meta: { active: false },
  };
  const generated = Medium.encode(value);
  assert.equal(Medium.encodedLength(value), generated.length);
  assert.deepEqual(Medium.decode(generated), {
    name: "",
    items: [{}, { id: 0n, label: "" }],
    meta: { active: false },
  });
});

test("generated Account keeps proto2 explicit defaults on the wire", () => {
  const bytes = Account.encode({ retries: 0, active: false, plain: 0 });
  assert.deepEqual(Account.decode(bytes), {
    retries: 0,
    active: false,
    plain: 0,
  });
});

test("generated oneof members keep default values on the wire", () => {
  const schema = createSchema<{
    payload?:
      | { readonly case: "text"; readonly value: string }
      | { readonly case: "count"; readonly value: number }
      | { readonly case: undefined; readonly value?: undefined };
  }>([
    { number: 1, name: "text", kind: "string", oneof: "payload" },
    { number: 2, name: "count", kind: "uint32", oneof: "payload" },
  ]);
  assert.deepEqual(
    schema.decode(
      schema.encode({ payload: { case: "text", value: "" } }),
    ),
    { payload: { case: "text", value: "" } },
  );
  assert.deepEqual(
    schema.decode(schema.encode({ payload: { case: "count", value: 0 } })),
    { payload: { case: "count", value: 0 } },
  );
});

test("generated maps keep empty values and packed keeps zeros", () => {
  const entry = createSchema<{ key?: string; value?: string }>([
    { number: 1, name: "key", kind: "string" },
    { number: 2, name: "value", kind: "string" },
  ]);
  const schema = createSchema<{ labels?: Record<string, string> }>([
    { number: 1, name: "labels", kind: "message", message: entry, map: true },
  ]);
  assert.deepEqual(schema.decode(schema.encode({ labels: { a: "" } })), {
    labels: { a: "" },
  });
  const packed = createSchema<{ values?: readonly number[] }>([
    { number: 1, name: "values", kind: "uint32", repeated: true, packed: true },
  ]);
  assert.deepEqual(packed.decode(packed.encode({ values: [0, 1] })), {
    values: [0, 1],
  });
});
