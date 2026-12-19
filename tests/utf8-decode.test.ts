import { strict as assert } from "node:assert";
import { test } from "node:test";
import { decodeUtf8, readString } from "../packages/proto/src/utf8.ts";
import { ProtoDecodeError } from "../packages/proto/src/wire.ts";

test("UTF-8 decoder preserves short ASCII, Unicode and BOM across ranges", () => {
  for (const text of [
    "",
    "12345678",
    "123456789",
    "\0\u007f",
    "ação",
    "😀",
    "a😀b",
    "\ufefftext",
    "中文".repeat(50),
  ]) {
    const encoded = new TextEncoder().encode(text);
    const bytes = new Uint8Array(encoded.length + 4).fill(255);
    bytes.set(encoded, 2);
    for (const input of [bytes, Buffer.from(bytes)]) {
      assert.equal(decodeUtf8(input, 2, bytes.length - 2), text);
    }
  }
});

test("UTF-8 decoder rejects malformed sequences instead of replacing them", () => {
  const cases: number[][] = [
    [128],
    [192, 128],
    [237, 160, 128],
    [240, 159],
    [244, 144, 128, 128],
    [255],
    [0xe1, 0x80],
  ];
  for (const sequence of cases) {
    for (const padding of [0, 16]) {
      const input = Uint8Array.from([
        ...Array<number>(padding).fill(65),
        ...sequence,
      ]);
      assert.throws(
        () => decodeUtf8(input, 0, input.length),
        (error: unknown) =>
          error instanceof ProtoDecodeError &&
          error.code === "invalid_utf8" &&
          /invalid UTF-8/.test(error.message),
      );
      assert.throws(
        () => decodeUtf8(Buffer.from(input), 0, input.length),
        /invalid UTF-8/,
      );
    }
  }
});

test("UTF-8 decoder accepts a legitimate replacement character", () => {
  assert.equal(decodeUtf8(new TextEncoder().encode("a�b"), 0, 5), "a�b");
  assert.equal(decodeUtf8(new TextEncoder().encode("�"), 0, 3), "�");
});

test("UTF-8 decoder block decoding handles every non-ASCII position and threshold boundary", () => {
  for (const length of [7, 8, 9, 15, 16, 24, 31, 32, 33, 64]) {
    for (let index = 0; index <= length; index++) {
      for (const suffix of ["é", "😀", "\ufeff"]) {
        const text = "x".repeat(index) + suffix + "y".repeat(length - index);
        const bytes = new TextEncoder().encode(text);
        assert.equal(decodeUtf8(bytes, 0, bytes.length), text);
      }
      const malformed = new Uint8Array(length + 1).fill(65);
      malformed[index] = 255;
      assert.throws(
        () => decodeUtf8(malformed, 0, malformed.length),
        /invalid UTF-8/,
      );
    }
  }
});

test("UTF-8 decoder rejects out-of-range inputs", () => {
  assert.throws(() => decodeUtf8(new Uint8Array(2), 0, 3), {
    code: "eof",
    message: "invalid UTF-8 input range",
  });
  assert.throws(() => decodeUtf8(new Uint8Array(2), -1, 1), { code: "eof" });
  assert.throws(() => decodeUtf8(new Uint8Array(2), 2, 1), { code: "eof" });
});

test("readString advances past one length-delimited string field", () => {
  const body = new TextEncoder().encode("ação");
  const bytes = Uint8Array.from([body.length, ...body, 0x08, 0x01]);
  const state = { offset: 0 };
  assert.equal(readString(bytes, state), "ação");
  assert.equal(state.offset, 1 + body.length);
  const bad = { offset: 0 };
  assert.throws(
    () => readString(Uint8Array.from([2, 0x41, 0x80]), bad),
    /invalid UTF-8/,
  );
});
