import { strict as assert } from "node:assert";
import { create, fromBinary, toBinary } from "@bufbuild/protobuf";
import {
  MediumSchema,
  TinyIntSchema,
  TinyStringSchema,
} from "../../.cache/bench-generated/buf/bench_pb.ts";
import {
  LargePackedSchema,
  LargeSchema,
  Utf8TextSchema,
  WideSchema,
} from "../../.cache/bench-generated/buf/scenarios_pb.ts";
import { CatalogSchema } from "../../.cache/bench-generated/buf/map_pb.ts";
import { EventSchema } from "../../.cache/bench-generated/buf/oneof_pb.ts";
import { run, values } from "./common.ts";

const encodeAs =
  (schema: unknown, value: unknown) =>
  (): Uint8Array =>
    toBinary(schema as never, create(schema as never, value as never));
const decodeAs =
  (schema: unknown) =>
  (bytes: Uint8Array): unknown =>
    fromBinary(schema as never, bytes);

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

run("buf", {
  tinyInt: {
    decode: decodeAs(TinyIntSchema),
    encode: encodeAs(TinyIntSchema, values.tinyInt),
    check: (value) => assert.equal((value as { id?: bigint }).id, 42n),
  },
  tinyString: {
    decode: decodeAs(TinyStringSchema),
    encode: encodeAs(TinyStringSchema, values.tinyString),
    check: (value) =>
      assert.equal((value as { text?: string }).text, "benchmark"),
  },
  medium: {
    decode: decodeAs(MediumSchema),
    encode: encodeAs(MediumSchema, values.medium),
    check: checkMedium,
  },
  mediumUnknown: {
    decode: decodeAs(MediumSchema),
    encode: encodeAs(MediumSchema, values.mediumUnknown),
    check: checkMedium,
  },
  large: {
    decode: decodeAs(LargeSchema),
    encode: encodeAs(LargeSchema, values.large),
    check: (value) => {
      const large = value as { name?: string; items?: unknown[] };
      assert.equal(large.name, "benchmark large message");
      assert.equal(large.items?.length, 64);
    },
  },
  largeSelect: {
    decode: decodeAs(LargeSchema),
    encode: encodeAs(LargeSchema, values.largeSelect),
    check: (value) => {
      const large = value as { name?: string; notes?: string };
      assert.equal(large.name, "benchmark large message");
      assert.ok(large.notes?.startsWith("large-message notes:"));
    },
  },
  wide: {
    decode: decodeAs(WideSchema),
    encode: encodeAs(WideSchema, values.wide),
    check: (value) => {
      const wide = value as { id?: bigint; region?: string; quota?: bigint };
      assert.equal(wide.id, 987654321n);
      assert.equal(wide.region, "gru-1");
      assert.equal(wide.quota, 9007199254740991n);
    },
  },
  utf8: {
    decode: decodeAs(Utf8TextSchema),
    encode: encodeAs(Utf8TextSchema, values.utf8),
    check: (value) => {
      const utf8 = value as { text?: string; tags?: string[] };
      assert.equal(utf8.text, values.utf8.text);
      assert.equal(utf8.tags?.length, values.utf8.tags.length);
    },
  },
  largePacked: {
    decode: decodeAs(LargePackedSchema),
    encode: encodeAs(LargePackedSchema, values.largePacked),
    check: (value) => {
      const packed = value as { values?: readonly number[] };
      assert.equal(packed.values?.length, 4096);
      assert.equal(packed.values?.[4095], values.largePacked.values[4095]);
    },
  },
  maps: {
    decode: decodeAs(CatalogSchema),
    encode: encodeAs(CatalogSchema, values.maps),
    check: (value) => {
      const maps = value as { labels?: Record<string, string> };
      assert.equal(maps.labels?.["ação"], "utf8-key");
      assert.equal(Object.keys(maps.labels ?? {}).length, 8);
    },
  },
  oneof: {
    decode: decodeAs(EventSchema),
    encode: encodeAs(EventSchema, values.oneof),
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
