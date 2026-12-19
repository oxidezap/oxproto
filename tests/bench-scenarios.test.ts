import { strict as assert } from "node:assert";
import { test } from "node:test";
import * as protobuf from "protobufjs";
import {
  Large,
  LargeItem,
  LargePacked,
  Utf8Text,
  Wide,
} from "../packages/benchmark-fixtures/generated/scenarios.ts";
import { values } from "../benches/backends/common.ts";

const toPb = (value: unknown): unknown => {
  if (typeof value === "bigint") return value.toString();
  if (Array.isArray(value)) return value.map(toPb);
  if (value && typeof value === "object")
    return Object.fromEntries(
      Object.entries(value).map(([key, entry]) => [key, toPb(entry)]),
    );
  return value;
};

test("scenario schemas round-trip the bench values", () => {
  assert.deepEqual(Large.decode(Large.encode(values.large)), values.large);
  assert.deepEqual(Wide.decode(Wide.encode(values.wide)), values.wide);
  assert.deepEqual(Utf8Text.decode(Utf8Text.encode(values.utf8)), values.utf8);
  assert.deepEqual(
    LargePacked.decode(LargePacked.encode(values.largePacked)),
    values.largePacked,
  );
  const item = { id: 9n, label: "nine", tags: ["a", ""] };
  assert.deepEqual(LargeItem.decode(LargeItem.encode(item)), item);
});

test("scenario encoders match protobufjs bytes", () => {
  const root = protobuf.loadSync("benches/fixtures/scenarios.proto");
  const cases = [
    ["Large", Large.encode(values.large), values.large],
    ["Wide", Wide.encode(values.wide), values.wide],
    ["Utf8Text", Utf8Text.encode(values.utf8), values.utf8],
    ["LargePacked", LargePacked.encode(values.largePacked), values.largePacked],
  ] as const;
  for (const [name, encoded, value] of cases) {
    const type = root.lookupType(name);
    const reference = type.encode(type.create(toPb(value) as never)).finish();
    assert.deepEqual([...encoded], [...reference], name);
  }
});

test("scenario encodedLength always equals the encoded size", () => {
  assert.equal(Large.encodedLength(values.large), Large.encode(values.large).length);
  assert.equal(Wide.encodedLength(values.wide), Wide.encode(values.wide).length);
  assert.equal(
    Utf8Text.encodedLength(values.utf8),
    Utf8Text.encode(values.utf8).length,
  );
  assert.equal(
    LargePacked.encodedLength(values.largePacked),
    LargePacked.encode(values.largePacked).length,
  );
});
