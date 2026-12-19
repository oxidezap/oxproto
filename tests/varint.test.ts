import { strict as assert } from "node:assert";
import { test } from "node:test";
import {
  encodeVarint,
  fields,
  readLength32,
  readTag32,
  readVarint,
  readVarint32,
  skip,
  varintLength,
  varintLength64,
} from "../packages/proto/src/wire.ts";

const encodeBytes = (value: bigint): number[] => {
  const out: number[] = [];
  encodeVarint(value, out);
  return out;
};

test("varint encoding round-trips at every width boundary", () => {
  const values = [
    0n,
    1n,
    127n,
    128n,
    300n,
    16383n,
    16384n,
    2097151n,
    2097152n,
    268435455n,
    268435456n,
    34359738367n,
    34359738368n,
    4398046511103n,
    4398046511104n,
    (1n << 63n) - 1n,
    1n << 63n,
    (1n << 64n) - 1n,
  ];
  for (const value of values) {
    const bytes = Uint8Array.from(encodeBytes(value));
    const state = { offset: 0 };
    assert.equal(readVarint(bytes, state), value);
    assert.equal(state.offset, bytes.length);
    assert.equal(varintLength64(value), bytes.length);
  }
});

test("varint32 length helper matches encoded width", () => {
  const cases: Array<[number, number]> = [
    [0, 1],
    [127, 1],
    [128, 2],
    [16383, 2],
    [16384, 3],
    [2097151, 3],
    [2097152, 4],
    [268435455, 4],
    [268435456, 5],
    [4294967295, 5],
  ];
  for (const [value, width] of cases) assert.equal(varintLength(value), width);
  assert.equal(varintLength64(0n), 1);
  assert.equal(varintLength64((1n << 64n) - 1n), 10);
});

test("truncated varints throw eof", () => {
  for (const bytes of [[0x80], [0xff, 0xff], [0x80, 0x80, 0x80]]) {
    const state = { offset: 0 };
    assert.throws(() => readVarint(Uint8Array.from(bytes), state), {
      code: "eof",
      message: "truncated protobuf varint",
    });
  }
  const state32 = { offset: 0 };
  assert.throws(() => readVarint32(Uint8Array.from([0x80]), state32), {
    code: "eof",
  });
});

test("overflowing varints throw varint_overflow", () => {
  const tenBytes = Uint8Array.from([...Array<number>(9).fill(0xff), 0x7f]);
  assert.throws(() => readVarint(tenBytes, { offset: 0 }), {
    code: "varint_overflow",
    message: "protobuf varint overflow",
  });
  const sixBytes = Uint8Array.from([0x80, 0x80, 0x80, 0x80, 0x80, 0x01]);
  assert.throws(() => readVarint32(sixBytes, { offset: 0 }), {
    code: "varint_overflow",
    message: "protobuf uint32 varint overflow",
  });
  const lastByteTooWide = Uint8Array.from([
    0xff, 0xff, 0xff, 0xff, 0x1f,
  ]);
  assert.throws(() => readVarint32(lastByteTooWide, { offset: 0 }), {
    code: "varint_overflow",
  });
});

test("readVarint32 masks to unsigned 32 bits", () => {
  const bytes = Uint8Array.from(encodeBytes(4294967295n));
  assert.equal(readVarint32(bytes, { offset: 0 }), 4294967295);
});

test("tags reject field zero and reserved wire types", () => {
  assert.throws(() => readTag32(Uint8Array.from([0x00]), { offset: 0 }), {
    code: "invalid_tag",
    message: "invalid protobuf field tag",
  });
  for (const type of [6, 7]) {
    assert.throws(
      () => readTag32(Uint8Array.from([(1 << 3) | type]), { offset: 0 }),
      { code: "invalid_tag" },
    );
  }
  assert.equal(readTag32(Uint8Array.from([0x08]), { offset: 0 }), 8);
});

test("length reader rejects lengths past the buffer", () => {
  assert.throws(
    () => readLength32(Uint8Array.from([0x05, 0x61]), { offset: 0 }),
    { code: "eof", message: "truncated protobuf field" },
  );
  const state = { offset: 0 };
  assert.equal(readLength32(Uint8Array.from([0x02, 0x61, 0x62]), state), 2);
  assert.equal(state.offset, 1);
});

test("skip advances each wire type and rejects groups and truncation", () => {
  const cases: Array<[number, number[], number]> = [
    [0, [0x96, 0x01], 2],
    [1, [1, 2, 3, 4, 5, 6, 7, 8], 8],
    [2, [0x03, 1, 2, 3], 4],
    [5, [1, 2, 3, 4], 4],
  ];
  for (const [type, body, consumed] of cases) {
    const state = { offset: 0 };
    skip(Uint8Array.from(body), state, type as 0 | 1 | 2 | 5);
    assert.equal(state.offset, consumed);
  }
  for (const type of [3, 4]) {
    assert.throws(
      () => skip(Uint8Array.from([0]), { offset: 0 }, type as never),
      { code: "invalid_wire_type" },
    );
  }
  assert.throws(
    () => skip(Uint8Array.from([1, 2]), { offset: 0 }, 5),
    { code: "eof" },
  );
  assert.throws(
    () => skip(Uint8Array.from([0x05, 0x61]), { offset: 0 }, 2),
    { code: "eof" },
  );
});

test("fields lists slices with value starts", () => {
  const bytes = Uint8Array.from([
    0x08, 0x96, 0x01,
    0x12, 0x03, 0x61, 0x62, 0x63,
    0x1d, 1, 2, 3, 4,
  ]);
  assert.deepEqual(fields(bytes), [
    { number: 1, type: 0, start: 0, end: 3, valueStart: 1 },
    { number: 2, type: 2, start: 3, end: 8, valueStart: 4 },
    { number: 3, type: 5, start: 8, end: 13, valueStart: 9 },
  ]);
  assert.throws(() => fields(bytes, 4), { code: "size_limit" });
});
