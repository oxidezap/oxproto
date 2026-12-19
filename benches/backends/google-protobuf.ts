import { strict as assert } from "node:assert";
import { createRequire } from "node:module";
import { run, values } from "./common.ts";

/* eslint-disable @typescript-eslint/no-explicit-any */
type AnyMessage = any;
const require = createRequire(import.meta.url);
const bench = require(
  "../../.cache/bench-generated/google-protobuf/bench_pb.cjs",
) as Record<string, AnyMessage>;
const scenarios = require(
  "../../.cache/bench-generated/google-protobuf/scenarios_pb.cjs",
) as Record<string, AnyMessage>;
const mapModule = require(
  "../../.cache/bench-generated/google-protobuf/map_pb.cjs",
) as Record<string, AnyMessage>;
const oneofModule = require(
  "../../.cache/bench-generated/google-protobuf/oneof_pb.cjs",
) as Record<string, AnyMessage>;

const buildMediumItem = (value: (typeof values.medium.items)[number]) => {
  const item = new bench.MediumItem();
  item.setId(value.id.toString());
  item.setLabel(value.label);
  for (const tag of value.tags) item.addTags(tag);
  return item;
};
const buildMediumMeta = (value: typeof values.medium.meta) => {
  const meta = new bench.MediumMeta();
  meta.setActive(value.active);
  meta.setUpdatedAt(value.updatedAt.toString());
  meta.setSource(value.source);
  return meta;
};
const buildMedium = (value: typeof values.medium) => {
  const medium = new bench.Medium();
  medium.setName(value.name);
  for (const item of value.items) medium.addItems(buildMediumItem(item));
  medium.setScoresList([...value.scores]);
  medium.setMeta(buildMediumMeta(value.meta));
  return medium;
};
const buildLargeItem = (value: (typeof values.large.items)[number]) => {
  const item = new scenarios.LargeItem();
  item.setId(value.id.toString());
  item.setLabel(value.label);
  for (const tag of value.tags) item.addTags(tag);
  return item;
};
const buildLarge = (value: typeof values.large) => {
  const large = new scenarios.Large();
  large.setName(value.name);
  for (const item of value.items) large.addItems(buildLargeItem(item));
  large.setScoresList([...value.scores]);
  large.setNotes(value.notes);
  return large;
};
const buildWide = (value: typeof values.wide) => {
  const wide = new scenarios.Wide();
  wide.setId(value.id.toString());
  wide.setName(value.name);
  wide.setCount(value.count);
  wide.setActive(value.active);
  wide.setCreated(value.created.toString());
  wide.setOwner(value.owner);
  wide.setScore(value.score);
  wide.setEnabled(value.enabled);
  wide.setSource(value.source);
  wide.setUpdated(value.updated.toString());
  wide.setRank(value.rank);
  wide.setTitle(value.title);
  wide.setFlag(value.flag);
  wide.setSeq(value.seq.toString());
  wide.setGroup(value.group);
  wide.setTotal(value.total);
  wide.setMode(value.mode);
  wide.setArchived(value.archived);
  wide.setReference(value.reference.toString());
  wide.setDesc(value.desc);
  wide.setLimit(value.limit);
  wide.setVerified(value.verified);
  wide.setRegion(value.region);
  wide.setQuota(value.quota.toString());
  return wide;
};
const buildUtf8Text = (value: typeof values.utf8) => {
  const message = new scenarios.Utf8Text();
  message.setText(value.text);
  for (const tag of value.tags) message.addTags(tag);
  return message;
};
const buildLargePacked = (value: typeof values.largePacked) => {
  const message = new scenarios.LargePacked();
  message.setValuesList([...value.values]);
  return message;
};
const buildCatalog = (value: typeof values.maps) => {
  const catalog = new mapModule.Catalog();
  const labels = catalog.getLabelsMap();
  for (const [key, entry] of Object.entries(value.labels))
    labels.set(key, entry);
  return catalog;
};
const buildEvent = () => {
  const event = new oneofModule.Event();
  event.setText(values.oneof.payload.value);
  return event;
};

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
const decodeMedium = (bytes: Uint8Array): unknown => {
  const medium = bench.Medium.deserializeBinary(bytes);
  return {
    items: medium.getItemsList(),
    scores: medium.getScoresList(),
    meta: { active: medium.getMeta()?.getActive() },
  };
};
const decodeLarge = (bytes: Uint8Array): unknown => {
  const large = scenarios.Large.deserializeBinary(bytes);
  return {
    name: large.getName(),
    notes: large.getNotes(),
    items: large.getItemsList(),
  };
};

run("google-protobuf", {
  tinyInt: {
    decode: (bytes) => {
      const message = bench.TinyInt.deserializeBinary(bytes);
      return { id: Number(message.getId()) };
    },
    encode: () => {
      const message = new bench.TinyInt();
      message.setId(values.tinyInt.id.toString());
      return message.serializeBinary();
    },
    check: (value) => assert.equal((value as { id?: number }).id, 42),
  },
  tinyString: {
    decode: (bytes) => {
      const message = bench.TinyString.deserializeBinary(bytes);
      return { text: message.getText() };
    },
    encode: () => {
      const message = new bench.TinyString();
      message.setText(values.tinyString.text);
      return message.serializeBinary();
    },
    check: (value) =>
      assert.equal((value as { text?: string }).text, "benchmark"),
  },
  medium: {
    decode: decodeMedium,
    encode: () => buildMedium(values.medium).serializeBinary(),
    check: checkMedium,
  },
  mediumUnknown: {
    decode: decodeMedium,
    encode: () => buildMedium(values.mediumUnknown).serializeBinary(),
    check: checkMedium,
  },
  large: {
    decode: decodeLarge,
    encode: () => buildLarge(values.large).serializeBinary(),
    check: (value) => {
      const large = value as { name?: string; items?: unknown[] };
      assert.equal(large.name, "benchmark large message");
      assert.equal(large.items?.length, 64);
    },
  },
  largeSelect: {
    decode: decodeLarge,
    encode: () => buildLarge(values.largeSelect).serializeBinary(),
    check: (value) => {
      const large = value as { name?: string; notes?: string };
      assert.equal(large.name, "benchmark large message");
      assert.ok(large.notes?.startsWith("large-message notes:"));
    },
  },
  wide: {
    decode: (bytes) => {
      const wide = scenarios.Wide.deserializeBinary(bytes);
      return {
        id: Number(wide.getId()),
        region: wide.getRegion(),
        quota: String(wide.getQuota()),
      };
    },
    encode: () => buildWide(values.wide).serializeBinary(),
    check: (value) => {
      const wide = value as { id?: number; region?: string; quota?: string };
      assert.equal(wide.id, 987654321);
      assert.equal(wide.region, "gru-1");
      assert.equal(wide.quota, "9007199254740991");
    },
  },
  utf8: {
    decode: (bytes) => {
      const message = scenarios.Utf8Text.deserializeBinary(bytes);
      return { text: message.getText(), tags: message.getTagsList() };
    },
    encode: () => buildUtf8Text(values.utf8).serializeBinary(),
    check: (value) => {
      const utf8 = value as { text?: string; tags?: string[] };
      assert.equal(utf8.text, values.utf8.text);
      assert.equal(utf8.tags?.length, values.utf8.tags.length);
    },
  },
  largePacked: {
    decode: (bytes) => {
      const message = scenarios.LargePacked.deserializeBinary(bytes);
      return { values: message.getValuesList() };
    },
    encode: () => buildLargePacked(values.largePacked).serializeBinary(),
    check: (value) => {
      const packed = value as { values?: readonly number[] };
      assert.equal(packed.values?.length, 4096);
      assert.equal(packed.values?.[4095], values.largePacked.values[4095]);
    },
  },
  maps: {
    decode: (bytes) => {
      const catalog = mapModule.Catalog.deserializeBinary(bytes);
      const labels: Record<string, string> = {};
      catalog.getLabelsMap().forEach((entry: string, key: string) => {
        labels[key] = entry;
      });
      return { labels };
    },
    encode: () => buildCatalog(values.maps).serializeBinary(),
    check: (value) => {
      const maps = value as { labels?: Record<string, string> };
      assert.equal(maps.labels?.["ação"], "utf8-key");
      assert.equal(Object.keys(maps.labels ?? {}).length, 8);
    },
  },
  oneof: {
    decode: (bytes) => {
      const event = oneofModule.Event.deserializeBinary(bytes);
      if (event.getPayloadCase() === oneofModule.Event.PayloadCase.TEXT)
        return { payload: { case: "text", value: event.getText() } };
      return {};
    },
    encode: () => buildEvent().serializeBinary(),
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
