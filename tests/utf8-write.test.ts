import { strict as assert } from "node:assert";
import { test } from "node:test";
import { utf8ByteLength, writeUtf8 } from "../packages/proto/src/index.ts";

test("writeUtf8 writes ASCII through the single-byte fast path", () => {
  const out = new Uint8Array(8).fill(0xee);
  assert.equal(writeUtf8("abc", out, 2, 3), 5);
  assert.deepEqual([...out], [0xee, 0xee, 0x61, 0x62, 0x63, 0xee, 0xee, 0xee]);
});

test("writeUtf8 writes multibyte text at an offset", () => {
  const text = "ação😀";
  const byteLength = utf8ByteLength(text);
  const out = new Uint8Array(byteLength + 2).fill(0xee);
  assert.equal(writeUtf8(text, out, 1, byteLength), 1 + byteLength);
  assert.deepEqual(
    [...out.subarray(1, 1 + byteLength)],
    [...new TextEncoder().encode(text)],
  );
});

test("writeUtf8 writes the replacement character instead of unpaired surrogates", () => {
  const text = "a\ud800b";
  const byteLength = utf8ByteLength(text, false);
  const out = new Uint8Array(byteLength);
  writeUtf8(text, out, 0, byteLength);
  assert.deepEqual([...out], [...new TextEncoder().encode(text)]);
});

test("writeUtf8 rejects ranges outside the buffer", () => {
  const out = new Uint8Array(4);
  assert.throws(() => writeUtf8("ab", out, -1, 2), RangeError);
  assert.throws(() => writeUtf8("ab", out, 3, 2), {
    name: "RangeError",
    message: "UTF-8 output range exceeds buffer",
  });
  assert.throws(() => writeUtf8("ab", out, 0, -1), { name: "RangeError" });
});

test("writeUtf8 rejects a byte length that does not fit the text", () => {
  const out = new Uint8Array(8);
  assert.throws(() => writeUtf8("é", out, 0, 4), {
    name: "RangeError",
    message: "UTF-8 output size mismatch",
  });
});
