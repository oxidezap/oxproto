import { strict as assert } from "node:assert";
import {
  Medium,
  decodeTinyInt,
  decodeTinyString,
  encodeTinyInt,
  encodeTinyString,
} from "../../packages/benchmark-fixtures/generated/bench.ts";
import {
  Large,
  LargePacked,
  Utf8Text,
  Wide,
} from "../../packages/benchmark-fixtures/generated/scenarios.ts";
import { Catalog } from "../../packages/benchmark-fixtures/generated/map.ts";
import { Event } from "../../packages/benchmark-fixtures/generated/oneof.ts";
import { run, values } from "./common.ts";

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
const largeSelection = Large.select(({ name, notes }) => ({ name, notes }));

run("@oxidezap/proto", {
  tinyInt: {
    decode: decodeTinyInt,
    encode: () => encodeTinyInt(values.tinyInt),
    check: (value) => assert.equal((value as { id?: bigint }).id, 42n),
  },
  tinyString: {
    decode: decodeTinyString,
    encode: () => encodeTinyString(values.tinyString),
    check: (value) =>
      assert.equal((value as { text?: string }).text, "benchmark"),
  },
  medium: {
    decode: Medium.decode,
    encode: () => Medium.encode(values.medium),
    check: checkMedium,
  },
  mediumUnknown: {
    decode: Medium.decode,
    encode: () => Medium.encode(values.mediumUnknown),
    check: checkMedium,
  },
  large: {
    decode: Large.decode,
    encode: () => Large.encode(values.large),
    check: (value) => {
      const large = value as { name?: string; items?: unknown[] };
      assert.equal(large.name, "benchmark large message");
      assert.equal(large.items?.length, 64);
    },
  },
  largeSelect: {
    decode: largeSelection.decode,
    encode: () => Large.encode(values.largeSelect),
    check: (value) => {
      const selected = value as { name?: string; notes?: string };
      assert.equal(selected.name, "benchmark large message");
      assert.ok(selected.notes?.startsWith("large-message notes:"));
    },
  },
  wide: {
    decode: Wide.decode,
    encode: () => Wide.encode(values.wide),
    check: (value) => {
      const wide = value as { id?: bigint; region?: string; quota?: bigint };
      assert.equal(wide.id, 987654321n);
      assert.equal(wide.region, "gru-1");
      assert.equal(wide.quota, 9007199254740991n);
    },
  },
  utf8: {
    decode: Utf8Text.decode,
    encode: () => Utf8Text.encode(values.utf8),
    check: (value) => {
      const utf8 = value as { text?: string; tags?: string[] };
      assert.equal(utf8.text, values.utf8.text);
      assert.equal(utf8.tags?.length, values.utf8.tags.length);
    },
  },
  largePacked: {
    decode: LargePacked.decode,
    encode: () => LargePacked.encode(values.largePacked),
    check: (value) => {
      const packed = value as { values?: readonly number[] };
      assert.equal(packed.values?.length, 4096);
      assert.equal(packed.values?.[4095], values.largePacked.values[4095]);
    },
  },
  maps: {
    decode: Catalog.decode,
    encode: () => Catalog.encode(values.maps),
    check: (value) => {
      const maps = value as { labels?: Record<string, string> };
      assert.equal(maps.labels?.["ação"], "utf8-key");
      assert.equal(Object.keys(maps.labels ?? {}).length, 8);
    },
  },
  oneof: {
    decode: Event.decode,
    encode: () => Event.encode(values.oneof),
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
