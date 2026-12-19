import { strict as assert } from "node:assert";
import { test } from "node:test";
import * as protobuf from "protobufjs";
import {
  collectOxSchemas,
  collectPbTypes,
  oxExportName,
} from "./waproto-vectors.ts";

const load = (path: string): Promise<Record<string, unknown>> => import(path);
const oxModule = await load("../.cache/waproto-js/whatsapp.js");
const root = await protobuf.load("tests/fixtures/waproto/whatsapp.proto");
const pbTypes = collectPbTypes(root);
const oxSchemas = collectOxSchemas(oxModule);

const schemaOf = (fqn: string) => {
  const schema = oxSchemas.get(oxExportName(fqn));
  assert.ok(schema, `missing schema ${fqn}`);
  return schema;
};

test("intentional: invalid UTF-8 throws in oxproto, protobufjs replaces", () => {
  const fqn = "whatsapp.AIMediaCollectionMessage";
  const oxSchema = schemaOf(fqn);
  const pbType = pbTypes.get(fqn)!;
  const bytes = Uint8Array.from([0x0a, 0x02, 0xff, 0xfe]);
  assert.throws(() => oxSchema.decode(bytes), /invalid UTF-8/);
  const pbDecoded = pbType.decode(bytes) as unknown as Record<string, unknown>;
  assert.equal(pbDecoded["collectionId"], "��");
  assert.equal(Object.hasOwn(pbDecoded, "collectionId"), true);
});

test("intentional: wire-type mismatch throws in oxproto, protobufjs skips", () => {
  const fqn = "whatsapp.BotModelMetadata";
  const oxSchema = schemaOf(fqn);
  const pbType = pbTypes.get(fqn)!;
  const bytes = Uint8Array.from([0x0a, 0x01, 0x05]);
  assert.throws(() => oxSchema.decode(bytes), /wire type/);
  const pbDecoded = pbType.decode(bytes) as unknown as Record<string, unknown>;
  assert.equal(Object.hasOwn(pbDecoded, "modelType"), false);
});

test("intentional: varint overflow throws in oxproto, protobufjs wraps", () => {
  const fqn = "whatsapp.LIDMigrationMappingSyncPayload";
  const oxSchema = schemaOf(fqn);
  const pbType = pbTypes.get(fqn)!;
  const bytes = Uint8Array.from([0x10, ...Array<number>(9).fill(0xff), 0x02]);
  assert.throws(() => oxSchema.decode(bytes), /varint/);
  const pbDecoded = pbType.decode(bytes) as unknown as Record<string, unknown>;
  assert.equal(Object.hasOwn(pbDecoded, "chatDbMigrationTimestamp"), true);
});
