import { strict as assert } from "node:assert";
import { test } from "node:test";
import { utf8ByteLength } from "../packages/proto/src/index.ts";

const encoder = new TextEncoder();

test("utf8ByteLength matches TextEncoder on valid text", () => {
  for (const text of [
    "",
    "ascii",
    "ação",
    "中文字符",
    "😀🚀",
    "café — naïve — Zürich",
    "\ufeffBOM",
    "a".repeat(300),
    "é".repeat(300),
  ]) {
    assert.equal(utf8ByteLength(text), encoder.encode(text).length);
    assert.equal(utf8ByteLength(text, false), encoder.encode(text).length);
  }
});

test("utf8ByteLength counts replacement bytes for unpaired surrogates when not strict", () => {
  for (const text of ["\ud800", "\udc00", "a\ud800b", "\ud800\ud800x", "x\udfff"]) {
    assert.equal(utf8ByteLength(text, false), encoder.encode(text).length);
  }
});

test("utf8ByteLength rejects unpaired surrogates in strict mode", () => {
  assert.throws(() => utf8ByteLength("\ud800"), {
    code: "invalid_utf8",
    message: "unpaired surrogate",
  });
  assert.throws(() => utf8ByteLength("a\udc00b", true, "name"), {
    code: "invalid_utf8",
    message: "unpaired surrogate in name",
  });
  assert.throws(() => utf8ByteLength("\ud800\ud800"), {
    code: "invalid_utf8",
  });
  assert.equal(utf8ByteLength("\ud800\udc00"), 4);
});
