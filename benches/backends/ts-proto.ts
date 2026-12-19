import { strict as assert } from "node:assert";
import {
  Medium,
  TinyInt,
  TinyString,
} from "../../.cache/bench-generated/ts-proto/bench.ts";
import {
  Large,
  LargePacked,
  Utf8Text,
  Wide,
} from "../../.cache/bench-generated/ts-proto/scenarios.ts";
import { Catalog } from "../../.cache/bench-generated/ts-proto/map.ts";
import { Event } from "../../.cache/bench-generated/ts-proto/oneof.ts";
import { run, values } from "./common.ts";

type Codec<T> = {
  encode(message: T): { finish(): Uint8Array };
  decode(input: Uint8Array): T;
};
const encodeAs =
  <T>(codec: Codec<T>, value: unknown) =>
  (): Uint8Array =>
    codec.encode(value as T).finish();
const decodeAs =
  <T>(codec: Codec<T>) =>
  (bytes: Uint8Array): unknown =>
    codec.decode(bytes);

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

run("ts-proto", {
  tinyInt: {
    decode: decodeAs(TinyInt),
    encode: encodeAs(TinyInt, values.tinyInt),
    check: (value) => assert.equal((value as { id?: bigint }).id, 42n),
  },
  tinyString: {
    decode: decodeAs(TinyString),
    encode: encodeAs(TinyString, values.tinyString),
    check: (value) =>
      assert.equal((value as { text?: string }).text, "benchmark"),
  },
  medium: {
    decode: decodeAs(Medium),
    encode: encodeAs(Medium, values.medium),
    check: checkMedium,
  },
  mediumUnknown: {
    decode: decodeAs(Medium),
    encode: encodeAs(Medium, values.mediumUnknown),
    check: checkMedium,
  },
  large: {
    decode: decodeAs(Large),
    encode: encodeAs(Large, values.large),
    check: (value) => {
      const large = value as { name?: string; items?: unknown[] };
      assert.equal(large.name, "benchmark large message");
      assert.equal(large.items?.length, 64);
    },
  },
  largeSelect: {
    decode: decodeAs(Large),
    encode: encodeAs(Large, values.largeSelect),
    check: (value) => {
      const large = value as { name?: string; notes?: string };
      assert.equal(large.name, "benchmark large message");
      assert.ok(large.notes?.startsWith("large-message notes:"));
    },
  },
  wide: {
    decode: decodeAs(Wide),
    encode: encodeAs(Wide, values.wide),
    check: (value) => {
      const wide = value as { id?: bigint; region?: string; quota?: bigint };
      assert.equal(wide.id, 987654321n);
      assert.equal(wide.region, "gru-1");
      assert.equal(wide.quota, 9007199254740991n);
    },
  },
  utf8: {
    decode: decodeAs(Utf8Text),
    encode: encodeAs(Utf8Text, values.utf8),
    check: (value) => {
      const utf8 = value as { text?: string; tags?: string[] };
      assert.equal(utf8.text, values.utf8.text);
      assert.equal(utf8.tags?.length, values.utf8.tags.length);
    },
  },
  largePacked: {
    decode: decodeAs(LargePacked),
    encode: encodeAs(LargePacked, values.largePacked),
    check: (value) => {
      const packed = value as { values?: readonly number[] };
      assert.equal(packed.values?.length, 4096);
      assert.equal(packed.values?.[4095], values.largePacked.values[4095]);
    },
  },
  maps: {
    decode: decodeAs(Catalog),
    encode: encodeAs(Catalog, values.maps),
    check: (value) => {
      const maps = value as { labels?: Record<string, string> };
      assert.equal(maps.labels?.["ação"], "utf8-key");
      assert.equal(Object.keys(maps.labels ?? {}).length, 8);
    },
  },
  oneof: {
    decode: decodeAs(Event),
    encode: () => Event.encode({ text: values.oneof.payload.value }).finish(),
    check: (value) => {
      const event = value as { text?: string };
      assert.equal(
        event.text,
        "oneof benchmark payload with enough length to be interesting",
      );
    },
  },
});
