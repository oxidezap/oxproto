import { strict as assert } from "node:assert";
import { createRequire } from "node:module";
import { run, values } from "./common.ts";

const require = createRequire(import.meta.url);
const generated = require(
  "../../.cache/bench-generated/protobufjs/bench.cjs",
) as Record<
  string,
  {
    encode(value: unknown): { finish(): Uint8Array };
    decode(bytes: Uint8Array): Record<string, unknown>;
  }
>;

const toPb = (value: unknown): unknown => {
  if (typeof value === "bigint") return Number(value);
  if (Array.isArray(value)) return value.map(toPb);
  if (value instanceof Uint8Array) return value;
  if (value && typeof value === "object")
    return Object.fromEntries(
      Object.entries(value).map(([key, entry]) => [key, toPb(entry)]),
    );
  return value;
};
const encodeAs =
  (type: string, value: unknown) =>
  (): Uint8Array =>
    generated[type]!.encode(toPb(value)).finish();
const decodeAs =
  (type: string) =>
  (bytes: Uint8Array): unknown =>
    generated[type]!.decode(bytes);

const checkMedium = (value: unknown) => {
  const medium = value as {
    items?: unknown[];
    scores?: unknown[];
    meta?: { active?: boolean };
  };
  assert.equal(medium.items?.length, 12);
  assert.equal(medium.scores?.length, 32);
  assert.equal(medium.meta?.active, true);
};

run("protobufjs", {
  tinyInt: {
    decode: decodeAs("TinyInt"),
    encode: () => encodeAs("TinyInt", values.tinyInt)(),
    check: (value) =>
      assert.equal(Number((value as { id?: unknown }).id), 42),
  },
  tinyString: {
    decode: decodeAs("TinyString"),
    encode: () => encodeAs("TinyString", values.tinyString)(),
    check: (value) =>
      assert.equal((value as { text?: string }).text, "benchmark"),
  },
  medium: {
    decode: decodeAs("Medium"),
    encode: () => encodeAs("Medium", values.medium)(),
    check: checkMedium,
  },
  mediumUnknown: {
    decode: decodeAs("Medium"),
    encode: () => encodeAs("Medium", values.mediumUnknown)(),
    check: checkMedium,
  },
  large: {
    decode: decodeAs("Large"),
    encode: () => encodeAs("Large", values.large)(),
    check: (value) => {
      const large = value as { name?: string; items?: unknown[] };
      assert.equal(large.name, "benchmark large message");
      assert.equal(large.items?.length, 64);
    },
  },
  largeSelect: {
    decode: decodeAs("Large"),
    encode: () => encodeAs("Large", values.largeSelect)(),
    check: (value) => {
      const large = value as { name?: string; notes?: string };
      assert.equal(large.name, "benchmark large message");
      assert.ok(large.notes?.startsWith("large-message notes:"));
    },
  },
  wide: {
    decode: decodeAs("Wide"),
    encode: () => encodeAs("Wide", values.wide)(),
    check: (value) => {
      const wide = value as { id?: unknown; region?: string; quota?: unknown };
      assert.equal(Number(wide.id), 987654321);
      assert.equal(wide.region, "gru-1");
      assert.equal(Number(wide.quota), 9007199254740991);
    },
  },
  utf8: {
    decode: decodeAs("Utf8Text"),
    encode: () => encodeAs("Utf8Text", values.utf8)(),
    check: (value) => {
      const utf8 = value as { text?: string; tags?: string[] };
      assert.equal(utf8.text, values.utf8.text);
      assert.equal(utf8.tags?.length, values.utf8.tags.length);
    },
  },
  largePacked: {
    decode: decodeAs("LargePacked"),
    encode: () => encodeAs("LargePacked", values.largePacked)(),
    check: (value) => {
      const packed = value as { values?: readonly number[] };
      assert.equal(packed.values?.length, 4096);
      assert.equal(packed.values?.[4095], values.largePacked.values[4095]);
    },
  },
  maps: {
    decode: decodeAs("Catalog"),
    encode: () => encodeAs("Catalog", values.maps)(),
    check: (value) => {
      const maps = value as { labels?: Record<string, string> };
      assert.equal(maps.labels?.["ação"], "utf8-key");
      assert.equal(Object.keys(maps.labels ?? {}).length, 8);
    },
  },
  oneof: {
    decode: (bytes) => {
      const decoded = generated.Event!.decode(bytes) as {
        text?: string;
        image?: Uint8Array;
      };
      if (decoded.text !== undefined)
        return { payload: { case: "text", value: decoded.text } };
      if (decoded.image !== undefined)
        return { payload: { case: "image", value: decoded.image } };
      return {};
    },
    encode: () =>
      generated.Event!.encode({
        text: values.oneof.payload.value,
      }).finish(),
    check: (value) => {
      const event = value as {
        payload?: { case: string; value?: unknown };
      };
      assert.equal(event.payload?.case, "text");
      assert.equal(
        event.payload?.value,
        "oneof benchmark payload with enough length to be interesting",
      );
    },
  },
});
