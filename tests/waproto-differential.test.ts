import { strict as assert } from "node:assert";
import { test } from "node:test";
import * as protobuf from "protobufjs";
import {
  buildMessage,
  buildRequiredOnly,
  canon,
  collectOxSchemas,
  collectPbEnums,
  collectPbTypes,
  compareMessage,
  oxExportName,
  type OxSchema,
} from "./waproto-vectors.ts";

const load = (path: string): Promise<Record<string, unknown>> => import(path);
const oxModule = await load("../.cache/waproto-js/whatsapp.js");
const root = await protobuf.load("tests/fixtures/waproto/whatsapp.proto");
const pbTypes = collectPbTypes(root);
const pbEnums = collectPbEnums(root);
const oxSchemas = collectOxSchemas(oxModule);

test("every whatsapp message generates an ox schema", () => {
  const missing: string[] = [];
  for (const fqn of pbTypes.keys()) {
    if (!oxSchemas.has(oxExportName(fqn))) missing.push(fqn);
  }
  assert.deepEqual(missing, []);
  assert.ok(pbTypes.size > 700, `expected full file, got ${pbTypes.size}`);
});

test("every whatsapp enum matches protobufjs", () => {
  assert.ok(pbEnums.size >= 217, `expected 217 enums, got ${pbEnums.size}`);
  for (const [fqn, pbEnum] of pbEnums) {
    const name = oxExportName(fqn);
    const oxEnum = oxModule[name] as
      Record<string, string | number> | undefined;
    assert.ok(oxEnum, `missing enum ${name}`);
    const forward: Record<string, number> = {};
    for (const [key, value] of Object.entries(oxEnum)) {
      if (typeof value === "number") forward[key] = value;
    }
    assert.deepEqual(forward, { ...pbEnum.values }, `enum ${name}`);
  }
});

for (const [fqn, pbType] of pbTypes) {
  const name = oxExportName(fqn);
  test(`differential ${fqn}`, () => {
    const oxSchema = oxSchemas.get(name) as OxSchema | undefined;
    assert.ok(oxSchema, `missing schema ${name}`);
    for (const variant of [0, 1]) {
      const tag = variant === 0 ? fqn : `${fqn}#zero`;
      const sample = buildMessage(pbType, 2, false, variant);
      const pbCreated = pbType.create(sample.pb);
      const pbBytes = pbType.encode(pbCreated).finish();
      const oxBytes = oxSchema.encode(sample.ox);
      assert.equal(
        Buffer.from(oxBytes).toString("hex"),
        Buffer.from(pbBytes).toString("hex"),
        `${tag}: encode bytes`,
      );
      assert.equal(
        oxSchema.encodedLength(sample.ox),
        oxBytes.length,
        `${tag}: encodedLength`,
      );
      const oxDecoded = oxSchema.decode(pbBytes) as Record<string, unknown>;
      const pbDecoded = pbType.decode(pbBytes) as unknown as Record<
        string,
        unknown
      >;
      compareMessage(oxSchema, pbType, oxDecoded, pbDecoded, tag);
      const pbDecodedOx = pbType.decode(oxBytes) as unknown as Record<
        string,
        unknown
      >;
      const oxDecodedOx = oxSchema.decode(oxBytes) as Record<string, unknown>;
      compareMessage(oxSchema, pbType, oxDecodedOx, pbDecodedOx, `${tag}#ox`);
      const oxReencode = oxSchema.encode(oxDecoded);
      assert.equal(
        Buffer.from(oxReencode).toString("hex"),
        Buffer.from(pbBytes).toString("hex"),
        `${tag}: re-encode`,
      );
    }
    const empty = new Uint8Array(0);
    let oxEmpty: Record<string, unknown> | undefined;
    let pbEmpty: Record<string, unknown> | undefined;
    let oxError: unknown;
    let pbError: unknown;
    try {
      oxEmpty = oxSchema.decode(empty) as Record<string, unknown>;
    } catch (error) {
      oxError = error;
    }
    try {
      pbEmpty = pbType.decode(empty) as unknown as Record<string, unknown>;
    } catch (error) {
      pbError = error;
    }
    if (pbError !== undefined || oxError !== undefined) {
      assert.ok(
        pbError instanceof Error && /missing required/.test(pbError.message),
        `${fqn}: pb empty error ${pbError}`,
      );
      assert.ok(
        oxError instanceof Error &&
          /missing required/.test(String((oxError as Error)?.message)),
        `${fqn}: ox empty error ${oxError}`,
      );
      assert.equal(
        String((oxError as Error).message),
        String((pbError as Error).message),
        `${fqn}: required error text`,
      );
    } else {
      compareMessage(oxSchema, pbType, oxEmpty!, pbEmpty!, `${fqn}#empty`);
      assert.equal(
        oxSchema.encode(oxEmpty!).length,
        0,
        `${fqn}: empty re-encode`,
      );
    }
    void canon;
  });
}

test("explicit defaults encode when set and read when absent", () => {
  const expectations: Array<[string, string, string, unknown]> = [];
  for (const [fqn, pbType] of pbTypes) {
    for (const field of pbType.fieldsArray) {
      if (field.repeated || field.map || field.partOf) continue;
      const raw = (field.options as { default?: unknown } | null)?.default;
      if (raw === undefined) continue;
      const short = oxExportName(fqn);
      const spec = oxSchemas
        .get(short)
        ?.fields.find((s) => s.number === field.id);
      assert.ok(spec, `${fqn}.${field.name} spec`);
      assert.ok(
        spec!.default !== undefined,
        `${fqn}.${field.name} schema default`,
      );
      expectations.push([fqn, short, field.name, spec!.default]);
    }
  }
  assert.ok(
    expectations.length >= 27,
    `expected 27 defaults, got ${expectations.length}`,
  );
  for (const [fqn, short, field, expected] of expectations) {
    const pbType = pbTypes.get(fqn)!;
    const oxSchema = oxSchemas.get(short)!;
    const pbField = pbType.fields[field]!;
    const spec = oxSchema.fields.find((s) => s.number === pbField.id)!;
    assert.equal(spec.default, expected, `${fqn}.${field} schema default`);
    const minimal = buildRequiredOnly(pbType);
    const absentOx = oxSchema.decode(oxSchema.encode(minimal.ox)) as Record<
      string,
      unknown
    >;
    assert.equal(absentOx[spec.name], expected, `${fqn}.${field} ox read`);
    assert.equal(
      Object.hasOwn(absentOx, spec.name),
      false,
      `${fqn}.${field} ox presence`,
    );
    const absentPb = pbType.decode(
      pbType.encode(pbType.create(minimal.pb)).finish(),
    ) as unknown as Record<string, unknown>;
    assert.equal(absentPb[field], expected, `${fqn}.${field} pb read`);
    assert.equal(
      Object.hasOwn(absentPb, field),
      false,
      `${fqn}.${field} pb presence`,
    );
    const setOx = { ...minimal.ox, [spec.name]: expected };
    const setPb = pbType.create({ ...minimal.pb, [field]: expected });
    const oxBytes = oxSchema.encode(setOx);
    const pbBytes = pbType.encode(setPb).finish();
    assert.ok(oxBytes.length > 0, `${fqn}.${field} ox emits default`);
    assert.equal(
      Buffer.from(oxBytes).toString("hex"),
      Buffer.from(pbBytes).toString("hex"),
      `${fqn}.${field} default bytes`,
    );
  }
});

test("negative and non-zero enum values round-trip on both sides", () => {
  let covered = 0;
  let coveredNegative = 0;
  for (const [fqn, pbType] of pbTypes) {
    for (const field of pbType.fieldsArray) {
      const resolved = field.resolvedType;
      if (!(resolved instanceof protobuf.Enum)) continue;
      const numbers = Object.values(resolved.values).map(Number);
      const special = numbers.find((n) => n < 0) ?? numbers.find((n) => n > 0);
      if (special === undefined || field.repeated || field.map || field.partOf)
        continue;
      if (special < 0 && coveredNegative > 0) continue;
      const oxSchema = oxSchemas.get(oxExportName(fqn))!;
      const minimal = buildRequiredOnly(pbType);
      const spec = oxSchema.fields.find((s) => s.number === field.id)!;
      const oxValue = { ...minimal.ox, [spec.name]: special };
      const pbValue = pbType.create({ ...minimal.pb, [field.name]: special });
      const oxBytes = oxSchema.encode(oxValue);
      const pbBytes = pbType.encode(pbValue).finish();
      assert.equal(
        Buffer.from(oxBytes).toString("hex"),
        Buffer.from(pbBytes).toString("hex"),
        `${fqn}.${field.name}=${special}`,
      );
      const oxDecoded = oxSchema.decode(pbBytes) as Record<string, unknown>;
      assert.equal(oxDecoded[spec.name], special);
      covered++;
      if (special < 0) coveredNegative++;
      break;
    }
    if (covered >= 12 && coveredNegative > 0) break;
  }
  assert.ok(covered >= 12, `expected enum coverage, got ${covered}`);
  assert.ok(coveredNegative > 0, "expected a negative enum value");
});

test("every oneof member round-trips on both sides", () => {
  let groups = 0;
  let cases = 0;
  for (const [fqn, pbType] of pbTypes) {
    const seen = new Set<string>();
    const membersByGroup = new Map<string, number>();
    for (const field of pbType.fieldsArray) {
      if (!field.partOf) continue;
      if (seen.has(field.partOf.name)) continue;
      seen.add(field.partOf.name);
      membersByGroup.set(
        field.partOf.name,
        pbType.fieldsArray.filter((c) => c.partOf?.name === field.partOf!.name)
          .length,
      );
    }
    if (membersByGroup.size === 0) continue;
    groups += membersByGroup.size;
    const oxSchema = oxSchemas.get(oxExportName(fqn))!;
    const max = Math.max(...membersByGroup.values());
    for (let k = 0; k < max; k++) {
      const sample = buildMessage(pbType, 1, false, 0, k);
      const pbBytes = pbType.encode(pbType.create(sample.pb)).finish();
      const oxBytes = oxSchema.encode(sample.ox);
      assert.equal(
        Buffer.from(oxBytes).toString("hex"),
        Buffer.from(pbBytes).toString("hex"),
        `${fqn}#member${k} bytes`,
      );
      compareMessage(
        oxSchema,
        pbType,
        oxSchema.decode(pbBytes) as Record<string, unknown>,
        pbType.decode(pbBytes) as unknown as Record<string, unknown>,
        `${fqn}#member${k}`,
      );
      cases++;
    }
  }
  assert.equal(groups, 43);
  assert.ok(cases > 100, `expected oneof cases, got ${cases}`);
});

test("unknown fields are skipped by both decoders", () => {
  const cases = [
    "whatsapp.ADVDeviceIdentity",
    "whatsapp.Citation",
    "whatsapp.RoutingInfo",
    "whatsapp.Reportable",
  ];
  const unknownVarint = Uint8Array.from([248, 255, 3, 1]);
  const unknownLen = Uint8Array.from([242, 255, 3, 2, 9, 9]);
  for (const fqn of cases) {
    const pbType = pbTypes.get(fqn)!;
    const oxSchema = oxSchemas.get(oxExportName(fqn))!;
    const sample = buildMessage(pbType, 2, false);
    const base = pbType.encode(pbType.create(sample.pb)).finish();
    for (const extra of [unknownVarint, unknownLen]) {
      const bytes = new Uint8Array([...base, ...extra]);
      const oxDecoded = oxSchema.decode(bytes) as Record<string, unknown>;
      const pbDecoded = pbType.decode(bytes) as unknown as Record<
        string,
        unknown
      >;
      compareMessage(oxSchema, pbType, oxDecoded, pbDecoded, `${fqn}#unknown`);
      assert.equal(
        Buffer.from(oxSchema.encode(oxDecoded)).toString("hex"),
        Buffer.from(base).toString("hex"),
        `${fqn}: unknown dropped on re-encode`,
      );
    }
  }
});

test("unknown closed-enum values are dropped by both decoders", () => {
  const pbType = pbTypes.get("whatsapp.ADVDeviceIdentity")!;
  const oxSchema = oxSchemas.get("ADVDeviceIdentity")!;
  const bytes = pbType
    .encode(pbType.create({ rawId: 1, accountType: 99 }))
    .finish();
  const oxDecoded = oxSchema.decode(bytes) as Record<string, unknown>;
  assert.equal(Object.hasOwn(oxDecoded, "accountType"), false);
  assert.equal(oxDecoded["accountType"], 0);
  const pbDecoded = pbType.decode(bytes) as unknown as Record<string, unknown>;
  assert.equal(Object.hasOwn(pbDecoded, "accountType"), false);
  compareMessage(oxSchema, pbType, oxDecoded, pbDecoded, "unknown-enum");
  assert.equal(
    Buffer.from(oxSchema.encode(oxDecoded)).toString("hex"),
    Buffer.from(
      pbType.encode(pbDecoded as unknown as protobuf.Message).finish(),
    ).toString("hex"),
  );
});

test("packed and unpacked repeated scalars decode on both sides", () => {
  const packedType = pbTypes.get("whatsapp.ADVKeyIndexList")!;
  const packedOx = oxSchemas.get("ADVKeyIndexList")!;
  const unpackedType = pbTypes.get("whatsapp.RoutingInfo")!;
  const unpackedOx = oxSchemas.get("RoutingInfo")!;
  const packedSpec = packedOx.fields.find((s) => s.name === "validIndexes")!;
  assert.equal(packedSpec.packed, true);
  const unpackedSpec = unpackedOx.fields.find((s) => s.name === "clusterId")!;
  assert.ok(!unpackedSpec.packed);
  const cases: Array<[protobuf.Type, OxSchema, Uint8Array]> = [
    [packedType, packedOx, Uint8Array.from([34, 3, 1, 2, 3])],
    [packedType, packedOx, Uint8Array.from([32, 1, 32, 2, 32, 3])],
    [unpackedType, unpackedOx, Uint8Array.from([18, 3, 1, 2, 3])],
    [unpackedType, unpackedOx, Uint8Array.from([16, 1, 16, 2, 16, 3])],
  ];
  for (const [type, schema, bytes] of cases) {
    const oxDecoded = schema.decode(bytes) as Record<string, unknown>;
    const pbDecoded = type.decode(bytes) as unknown as Record<string, unknown>;
    compareMessage(schema, type, oxDecoded, pbDecoded, "packed");
    assert.deepEqual(
      [
        ...(oxDecoded[
          type === packedType ? "validIndexes" : "clusterId"
        ] as number[]),
      ],
      [1, 2, 3],
    );
  }
});
