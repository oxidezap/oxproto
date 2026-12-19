import * as protobuf from "protobufjs";

export interface OxFieldSpec {
  readonly number: number;
  readonly name: string;
  readonly kind: string;
  readonly repeated?: boolean;
  readonly packed?: boolean;
  readonly message?: OxSchema;
  readonly map?: boolean;
  readonly mapKey?: string;
  readonly oneof?: string;
  readonly required?: boolean;
  readonly default?: unknown;
  readonly closed?: boolean;
  readonly enumValues?: readonly number[];
}

export interface OxSchema {
  readonly fields: readonly OxFieldSpec[];
  encode(value: unknown, options?: unknown): Uint8Array;
  decode(bytes: Uint8Array, options?: unknown): Record<string, unknown>;
  encodedLength(value: unknown, options?: unknown): number;
}

type PbType = protobuf.Type;
type PbField = protobuf.Field;

const isMessageType = (value: unknown): value is PbType =>
  value instanceof protobuf.Type;

export function collectPbTypes(root: protobuf.Root): Map<string, PbType> {
  const types = new Map<string, PbType>();
  const walk = (ns: protobuf.Namespace, prefix: string): void => {
    const nested = ns.nested;
    if (!nested) return;
    for (const [name, node] of Object.entries(nested)) {
      const fqn = `${prefix}.${name}`;
      if (node instanceof protobuf.Type) types.set(fqn, node);
      if (node instanceof protobuf.Namespace) walk(node, fqn);
    }
  };
  const whatsapp = (root as protobuf.Namespace).nested?.["whatsapp"];
  if (whatsapp instanceof protobuf.Namespace) walk(whatsapp, "whatsapp");
  else throw new Error("whatsapp namespace not found");
  return types;
}

export function collectPbEnums(
  root: protobuf.Root,
): Map<string, protobuf.Enum> {
  const enums = new Map<string, protobuf.Enum>();
  const walk = (ns: protobuf.Namespace, prefix: string): void => {
    const nested = ns.nested;
    if (!nested) return;
    for (const [name, node] of Object.entries(nested)) {
      const fqn = `${prefix}.${name}`;
      if (node instanceof protobuf.Enum) enums.set(fqn, node);
      if (node instanceof protobuf.Namespace) walk(node, fqn);
    }
  };
  const whatsapp = (root as protobuf.Namespace).nested?.["whatsapp"];
  if (whatsapp instanceof protobuf.Namespace) walk(whatsapp, "whatsapp");
  return enums;
}

export function collectOxSchemas(
  module: Record<string, unknown>,
): Map<string, OxSchema> {
  const schemas = new Map<string, OxSchema>();
  for (const [name, value] of Object.entries(module)) {
    if (
      typeof value === "object" &&
      value !== null &&
      Array.isArray((value as OxSchema).fields) &&
      typeof (value as OxSchema).decode === "function" &&
      typeof (value as OxSchema).encode === "function"
    ) {
      schemas.set(name, value as OxSchema);
    }
  }
  return schemas;
}

const camel = (name: string): string =>
  name
    .split("_")
    .map((part, index) =>
      index === 0 ? part : part.charAt(0).toUpperCase() + part.slice(1),
    )
    .join("");

export function oxExportName(fqn: string): string {
  const parts = fqn.split(".").slice(1);
  if (parts.length === 1) return camel(parts[0]!);
  return parts.map((part) => camel(part)).join("_");
}

const scalarOx = (field: PbField, depth: number): unknown => {
  const n = field.id;
  switch (field.type) {
    case "string":
      return depth === 0 ? `héllo ✓ ${n}` : `s${n}d${depth}`;
    case "bytes":
      return Uint8Array.from([depth & 255, n & 255, 7]);
    case "bool":
      return n % 2 === 0;
    case "int32":
    case "sint32":
    case "sfixed32":
      return -(1000 + n);
    case "uint32":
    case "fixed32":
      return 100000 + n * 7;
    case "int64":
    case "sint64":
    case "sfixed64":
      return n % 2 === 1 ? BigInt(-(1000 + n)) : -(2n ** 40n) - BigInt(n);
    case "uint64":
    case "fixed64":
      return n % 2 === 1 ? BigInt(1000 + n) : 2n ** 63n + BigInt(n);
    case "float":
      return 0.5 * (n % 32) + 0.25;
    case "double":
      return -123.456e7 - n;
    default:
      throw new Error(`unexpected scalar ${field.type}`);
  }
};

const scalarPb = (field: PbField, depth: number): unknown => {
  const value = scalarOx(field, depth);
  if (typeof value === "bigint") return value.toString();
  if (value instanceof Uint8Array) return value.slice();
  return value;
};

const zeroOx = (field: PbField): unknown => {
  switch (field.type) {
    case "string":
      return "";
    case "bytes":
      return new Uint8Array(0);
    case "bool":
      return false;
    case "float":
    case "double":
      return 0;
    case "int64":
    case "sint64":
    case "sfixed64":
    case "uint64":
    case "fixed64":
      return 0n;
    default:
      return 0;
  }
};

const zeroPb = (field: PbField): unknown => {
  const value = zeroOx(field);
  if (typeof value === "bigint") return "0";
  return value;
};

export interface Sample {
  readonly ox: Record<string, unknown>;
  readonly pb: Record<string, unknown>;
}

function buildMapKeys(keyType: string): string[] {
  if (keyType === "string") return ["k1", "k2"];
  if (keyType === "bool") return ["true", "false"];
  return ["3", "7"];
}

function buildMapValue(
  field: PbField,
  budget: number,
  requiredOnly: boolean,
  second: boolean,
  variant = 0,
): { ox: unknown; pb: unknown } | undefined {
  const resolved = field.resolvedType;
  if (resolved && isMessageType(resolved)) {
    if (budget <= 0 && requiredOnly) return undefined;
    return budget <= 0
      ? buildRequiredOnly(resolved)
      : buildMessage(resolved, budget - 1, false, variant);
  }
  const scalar = { id: 2, type: field.type, name: "value" } as PbField;
  return second
    ? { ox: zeroOx(scalar), pb: zeroPb(scalar) }
    : { ox: scalarOx(scalar, 0), pb: scalarPb(scalar, 0) };
}

function buildFieldValue(
  field: PbField,
  budget: number,
  requiredOnly: boolean,
  second: boolean,
  variant = 0,
): { ox: unknown; pb: unknown } | undefined {
  if (field.map) {
    const keys = buildMapKeys(
      (field as unknown as { keyType?: string }).keyType || "string",
    );
    const ox: Record<string, unknown> = {};
    const pb: Record<string, unknown> = {};
    keys.forEach((key, index) => {
      const item = buildMapValue(
        field,
        budget,
        requiredOnly,
        second || index === 1 || variant === 1,
        variant,
      );
      if (!item) return;
      ox[key] = item.ox;
      pb[key] = item.pb;
    });
    return { ox, pb };
  }
  if (field.repeated) {
    if (variant === 1) {
      const only = buildValue(field, budget, requiredOnly, true, variant);
      if (!only) return undefined;
      return { ox: [only.ox], pb: [only.pb] };
    }
    const first = buildValue(field, budget, requiredOnly, false, variant);
    const rest = buildValue(field, budget, requiredOnly, true, variant);
    if (!first || !rest) return undefined;
    return { ox: [first.ox, rest.ox], pb: [first.pb, rest.pb] };
  }
  return buildValue(field, budget, requiredOnly, second, variant);
}

function buildValue(
  field: PbField,
  budget: number,
  requiredOnly: boolean,
  second: boolean,
  variant = 0,
): { ox: unknown; pb: unknown } | undefined {
  if (field.resolvedType) {
    if (field.resolvedType instanceof protobuf.Enum) {
      const values = Object.values(field.resolvedType.values).map(Number);
      const pick =
        second || variant === 1 ? values[0]! : values[values.length - 1]!;
      return { ox: pick, pb: pick };
    }
    if (isMessageType(field.resolvedType)) {
      if (budget <= 0 && !field.required && requiredOnly) return undefined;
      const child =
        budget <= 0
          ? buildRequiredOnly(field.resolvedType)
          : buildMessage(field.resolvedType, budget - 1, false, variant);
      return child;
    }
    throw new Error(`unresolved ${field.name}`);
  }
  if (second || variant === 1) return { ox: zeroOx(field), pb: zeroPb(field) };
  return { ox: scalarOx(field, 2 - budget), pb: scalarPb(field, 2 - budget) };
}

export function buildMessage(
  type: PbType,
  budget: number,
  requiredOnly: boolean,
  variant = 0,
  memberIndex?: number,
): Sample {
  const ox: Record<string, unknown> = {};
  const pb: Record<string, unknown> = {};
  const seenOneof = new Set<string>();
  for (const field of type.fieldsArray) {
    if (field.partOf) {
      const group = field.partOf.name;
      if (seenOneof.has(group)) continue;
      seenOneof.add(group);
      const members = type.fieldsArray.filter(
        (candidate) => candidate.partOf?.name === group,
      );
      const chosen =
        memberIndex !== undefined
          ? members[Math.min(memberIndex, members.length - 1)]!
          : variant === 1
            ? members[members.length - 1]!
            : members[0]!;
      if (requiredOnly && !chosen.required) continue;
      const item = buildFieldValue(
        chosen,
        budget,
        requiredOnly,
        false,
        variant,
      );
      if (!item) continue;
      ox[group] = { case: camel(chosen.name), value: item.ox };
      pb[chosen.name] = item.pb;
      continue;
    }
    if (requiredOnly && !field.required) continue;
    const item = buildFieldValue(field, budget, requiredOnly, false, variant);
    if (!item) continue;
    ox[camel(field.name)] = item.ox;
    pb[field.name] = item.pb;
  }
  return { ox, pb };
}

export function buildRequiredOnly(type: PbType): Sample {
  const ox: Record<string, unknown> = {};
  const pb: Record<string, unknown> = {};
  // Oneof members cannot be required, so groups stay unset here.
  const fill = (
    current: PbType,
    oxOut: Record<string, unknown>,
    pbOut: Record<string, unknown>,
  ): void => {
    for (const field of current.fieldsArray) {
      if (!field.required || field.partOf) continue;
      const item = buildValue(field, 0, true, false);
      if (!item) continue;
      if (
        typeof item.ox === "object" &&
        item.ox !== null &&
        !(item.ox instanceof Uint8Array) &&
        !Array.isArray(item.ox)
      ) {
        const nested = { ox: {}, pb: {} };
        fill(
          field.resolvedType as PbType,
          nested.ox as Record<string, unknown>,
          nested.pb as Record<string, unknown>,
        );
        oxOut[camel(field.name)] = nested.ox;
        pbOut[field.name] = nested.pb;
      } else {
        oxOut[camel(field.name)] = item.ox;
        pbOut[field.name] = item.pb;
      }
    }
  };
  fill(type, ox, pb);
  return { ox, pb };
}

export const canon = (value: unknown): unknown => {
  if (typeof value === "bigint") return `n:${value.toString()}`;
  if (value instanceof Uint8Array)
    return `b:${Buffer.from(value).toString("hex")}`;
  if (
    typeof value === "object" &&
    value !== null &&
    typeof (value as { toString?: unknown }).toString === "function" &&
    (value as { constructor?: { name?: string } }).constructor?.name === "Long"
  )
    return `n:${String(value)}`;
  if (Array.isArray(value)) return value.map(canon);
  if (typeof value === "object" && value !== null) {
    const out: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value)) out[key] = canon(item);
    return out;
  }
  return value;
};

const bytesEqual = (left: unknown, right: unknown): boolean => {
  if (!(left instanceof Uint8Array) || !(right instanceof Uint8Array))
    return false;
  if (left.length !== right.length) return false;
  for (let i = 0; i < left.length; i++) if (left[i] !== right[i]) return false;
  return true;
};

const longEqual = (left: unknown, right: unknown): boolean =>
  BigInt(
    typeof left === "bigint"
      ? left.toString()
      : typeof left === "number"
        ? String(left)
        : String(left),
  ).toString() ===
  BigInt(
    typeof right === "bigint"
      ? right.toString()
      : typeof right === "number"
        ? String(right)
        : String(right),
  ).toString();

export function compareValue(
  kind: string,
  oxValue: unknown,
  pbValue: unknown,
  path: string,
): void {
  switch (kind) {
    case "string":
    case "bool":
    case "int32":
    case "sint32":
    case "sfixed32":
    case "uint32":
    case "fixed32":
    case "enum":
    case "float":
    case "double":
      if (!Object.is(oxValue, pbValue))
        throw new Error(
          `${path}: scalar mismatch ox=${JSON.stringify(canon(oxValue))} pb=${JSON.stringify(canon(pbValue))}`,
        );
      return;
    case "int64":
    case "sint64":
    case "sfixed64":
    case "uint64":
    case "fixed64":
      if (!longEqual(oxValue, pbValue))
        throw new Error(
          `${path}: int64 mismatch ox=${JSON.stringify(canon(oxValue))} pb=${JSON.stringify(canon(pbValue))}`,
        );
      return;
    case "bytes":
      if (!bytesEqual(oxValue, pbValue))
        throw new Error(
          `${path}: bytes mismatch ox=${JSON.stringify(canon(oxValue))} pb=${JSON.stringify(canon(pbValue))}`,
        );
      return;
    default:
      throw new Error(`${path}: unexpected kind ${kind}`);
  }
}

export function compareMessage(
  oxSchema: OxSchema,
  pbType: PbType,
  oxValue: Record<string, unknown>,
  pbValue: Record<string, unknown>,
  path: string,
): void {
  const byNumber = new Map<number, PbField>(
    pbType.fieldsArray.map((field) => [field.id, field]),
  );
  const groups = new Map<string, OxFieldSpec[]>();
  for (const spec of oxSchema.fields) {
    if (spec.oneof) {
      const list = groups.get(spec.oneof) ?? [];
      list.push(spec);
      groups.set(spec.oneof, list);
    }
  }
  for (const [group, members] of groups) {
    const groupPath = `${path}.${group}`;
    const oxGroup = oxValue[group] as
      { case?: string; value?: unknown } | undefined;
    const pbCase = members.find((spec) => {
      const pbField = byNumber.get(spec.number);
      return pbField !== undefined && Object.hasOwn(pbValue, pbField.name);
    });
    if ((oxGroup === undefined) !== (pbCase === undefined))
      throw new Error(
        `${groupPath}: oneof presence mismatch ox=${oxGroup === undefined ? "absent" : (oxGroup as { case?: string }).case} pb=${pbCase?.name ?? "absent"}`,
      );
    if (oxGroup === undefined || pbCase === undefined) continue;
    const pbField = byNumber.get(pbCase.number)!;
    if ((oxGroup as { case?: string }).case !== camel(pbField.name))
      throw new Error(
        `${groupPath}: oneof case mismatch ox=${(oxGroup as { case?: string }).case} pb=${pbField.name}`,
      );
    compareFieldValue(
      pbCase,
      pbField,
      (oxGroup as { value?: unknown }).value,
      pbValue[pbField.name],
      groupPath,
    );
  }
  for (const spec of oxSchema.fields) {
    if (spec.oneof) continue;
    const pbField = byNumber.get(spec.number);
    if (!pbField)
      throw new Error(
        `${path}: spec ${spec.name}#${spec.number} lacks pb field`,
      );
    const fieldPath = `${path}.${spec.name}`;
    if (spec.map) {
      // Proto2 gives repeated and map fields no presence: protobufjs
      // materializes [] and {} on decode while oxproto leaves them absent.
      // Both encode to identical bytes, so comparison normalizes absence to
      // the empty collection instead of asserting own-property parity.
      const oxMap = (
        Object.hasOwn(oxValue, spec.name)
          ? (oxValue[spec.name] as Record<string, unknown>)
          : {}
      ) as Record<string, unknown>;
      const pbMap = (
        Object.hasOwn(pbValue, pbField.name)
          ? (pbValue[pbField.name] as Record<string, unknown>)
          : {}
      ) as Record<string, unknown>;
      const oxKeys = Object.keys(oxMap).sort();
      const pbKeys = Object.keys(pbMap).sort();
      if (JSON.stringify(oxKeys) !== JSON.stringify(pbKeys))
        throw new Error(`${fieldPath}: map keys mismatch`);
      const entry = pbField.resolvedType;
      const mapValueMessage = entry && isMessageType(entry) ? entry : null;
      const mapValueKind = mapValueMessage ? "message" : pbField.type;
      const oxEntry = spec.message;
      const oxValueSchema =
        oxEntry?.fields.find((f) => f.number === 2)?.message ?? null;
      const oxValueKind =
        oxEntry?.fields.find((f) => f.number === 2)?.kind ?? "string";
      for (const key of oxKeys) {
        if (mapValueMessage) {
          if (!oxValueSchema) throw new Error(`${fieldPath}: map value schema`);
          compareMessage(
            oxValueSchema,
            mapValueMessage,
            oxMap[key] as Record<string, unknown>,
            pbMap[key] as Record<string, unknown>,
            `${fieldPath}[${key}]`,
          );
        } else {
          compareValue(
            mapValueKind === "message" ? oxValueKind : mapValueKind,
            oxMap[key],
            pbMap[key],
            `${fieldPath}[${key}]`,
          );
        }
      }
      continue;
    }
    if (spec.repeated) {
      const oxList = (
        Object.hasOwn(oxValue, spec.name)
          ? (oxValue[spec.name] as unknown[])
          : []
      ) as unknown[];
      const pbList = (
        Object.hasOwn(pbValue, pbField.name)
          ? (pbValue[pbField.name] as unknown[])
          : []
      ) as unknown[];
      if (!Array.isArray(oxList) || !Array.isArray(pbList))
        throw new Error(`${fieldPath}: repeated shape mismatch`);
      if (oxList.length !== pbList.length)
        throw new Error(
          `${fieldPath}: repeated length ${oxList.length} vs ${pbList.length}`,
        );
      oxList.forEach((item, index) => {
        if (
          pbField.resolvedType &&
          isMessageType(pbField.resolvedType) &&
          spec.message
        ) {
          compareMessage(
            spec.message,
            pbField.resolvedType,
            item as Record<string, unknown>,
            pbList[index] as Record<string, unknown>,
            `${fieldPath}[${index}]`,
          );
        } else {
          compareValue(
            spec.kind,
            item,
            pbList[index],
            `${fieldPath}[${index}]`,
          );
        }
      });
      continue;
    }
    const oxHas = Object.hasOwn(oxValue, spec.name);
    const pbHas = Object.hasOwn(pbValue, pbField.name);
    if (oxHas !== pbHas)
      throw new Error(
        `${fieldPath}: presence mismatch ox=${oxHas} pb=${pbHas} oxKeys=${JSON.stringify(Object.keys(oxValue))}`,
      );
    if (!oxHas) {
      if (spec.default !== undefined) {
        const oxRead = canon(oxValue[spec.name]);
        const pbRead = canon(pbValue[pbField.name]);
        if (JSON.stringify(oxRead) !== JSON.stringify(pbRead))
          throw new Error(
            `${fieldPath}: default mismatch ox=${JSON.stringify(oxRead)} pb=${JSON.stringify(pbRead)}`,
          );
      }
      continue;
    }
    compareFieldValue(
      spec,
      pbField,
      oxValue[spec.name],
      pbValue[pbField.name],
      fieldPath,
    );
  }
}

function compareFieldValue(
  spec: OxFieldSpec,
  pbField: PbField,
  oxItem: unknown,
  pbItem: unknown,
  path: string,
): void {
  if (
    pbField.resolvedType &&
    isMessageType(pbField.resolvedType) &&
    spec.message
  ) {
    compareMessage(
      spec.message,
      pbField.resolvedType,
      oxItem as Record<string, unknown>,
      pbItem as Record<string, unknown>,
      path,
    );
    return;
  }
  compareValue(spec.kind, oxItem, pbItem, path);
}
