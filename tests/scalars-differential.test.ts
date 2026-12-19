import { strict as assert } from "node:assert";
import { test } from "node:test";
import * as protobuf from "protobufjs";
import { createSchema, type FieldSpec } from "../packages/proto/src/index.ts";

interface Scalars {
  [key: string]: unknown;
}
const definitions: readonly [string, string, unknown][] = [
  ["u32", "uint32", 300],
  ["i32", "int32", -7],
  ["s32", "sint32", -7],
  ["u64", "uint64", 9007199254740993n],
  ["i64", "int64", -7n],
  ["s64", "sint64", -7n],
  ["f32", "fixed32", 0xfedcba98],
  ["sf32", "sfixed32", -7],
  ["f64", "fixed64", 9007199254740993n],
  ["sf64", "sfixed64", -7n],
  ["float", "float", 1.5],
  ["double", "double", -2.25],
  ["flag", "bool", true],
  ["text", "string", "ação"],
  ["blob", "bytes", new Uint8Array([1, 2, 255])],
];
const specs: FieldSpec[] = definitions.map(([name, kind], index) => ({
  number: index + 1,
  name,
  kind: kind as FieldSpec["kind"],
}));
const schema = createSchema<Scalars>(specs);
const proto = definitions.reduce(
  (type, [name, kind], index) =>
    type.add(new protobuf.Field(name, index + 1, kind)),
  new protobuf.Type("Scalars"),
);

test("scalar encodings agree with protobufjs", () => {
  const value = Object.fromEntries(
    definitions.map(([name, , item]) => [name, item]),
  ) as Scalars;
  const ours = schema.encode(value);
  const reference = Uint8Array.from(
    proto
      .encode(
        proto.create(
          Object.fromEntries(
            definitions.map(([name, , item]) => [
              name,
              typeof item === "bigint" ? item.toString() : item,
            ]),
          ),
        ),
      )
      .finish(),
  );
  assert.deepEqual(ours, reference);
  const decoded = schema.decode(reference);
  assert.equal(decoded.i32, -7);
  assert.equal(decoded.s32, -7);
  assert.equal(decoded.i64, -7n);
  assert.equal(decoded.s64, -7n);
  assert.equal(decoded.f32, 0xfedcba98);
  assert.equal(decoded.sf32, -7);
  assert.equal(decoded.sf64, -7n);
  assert.equal(decoded.float, 1.5);
  assert.equal(decoded.double, -2.25);
});

test("wire type mismatches skip the field without consuming the rest", () => {
  const value = schema.decode(Uint8Array.from([0x0a, 0x01, 0x01, 0x10, 0x07]));
  assert.equal(value.u32, undefined);
  assert.equal(value.i32, 7);
});
