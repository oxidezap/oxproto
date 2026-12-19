import {
  encodeVarint,
  fields,
  readLength32,
  readTag32,
  readVarint,
  skip,
  varintLength,
  varintLength64,
  ProtoDecodeError,
  SizeLimitError,
  type FieldSlice,
  type WireType,
} from "./wire.ts";
import { decodeUtf8 } from "./utf8.ts";
export * from "./wire.ts";
export * from "./wasm.ts";
export * from "./utf8.ts";
export type ScalarKind =
  | "string"
  | "bytes"
  | "bool"
  | "enum"
  | "uint32"
  | "int32"
  | "sint32"
  | "uint64"
  | "int64"
  | "sint64"
  | "fixed32"
  | "sfixed32"
  | "fixed64"
  | "sfixed64"
  | "float"
  | "double"
  | "message";
export interface FieldSpec {
  readonly number: number;
  readonly name: string;
  readonly kind: ScalarKind;
  readonly repeated?: boolean;
  readonly packed?: boolean;
  readonly message?: Schema<unknown>;
  readonly map?: boolean;
  readonly mapKey?: ScalarKind;
  readonly oneof?: string;
  readonly defaultValue?: string | number | bigint | boolean;
  readonly default?: string | number | bigint | boolean;
  readonly explicit?: boolean;
  readonly required?: boolean;
  readonly closed?: boolean;
  readonly enumValues?: readonly number[];
}
export interface FieldRef<T> {
  readonly __fieldRef: T;
  readonly path: readonly number[];
}
export type Selector<T> = {
  readonly [K in keyof T]-?: T[K] extends object
    ? Selector<T[K]> & FieldRef<T[K]>
    : FieldRef<T[K]>;
};
export type ResolveSelection<T> =
  T extends FieldRef<infer V>
    ? V
    : T extends readonly unknown[]
      ? { [K in keyof T]: ResolveSelection<T[K]> }
      : T extends object
        ? { [K in keyof T]: ResolveSelection<T[K]> }
        : T;
export interface EncodeOptions {
  readonly deterministic?: boolean;
  readonly strictUtf8?: boolean;
}
export interface DecodeOptions {
  readonly maxBytes?: number;
  readonly maxDepth?: number;
  // Bytes fields decode as views over the input buffer by default. The view
  // shares memory with the input, so later mutations of the input stay visible
  // through the field, and retaining the field retains the whole input buffer.
  // Pass "copy" in generic decoding to decode an owned copy instead. Generated
  // decoders do not thread decode options and always return views.
  readonly bytes?: "copy" | "view";
  readonly report?: DecodeReport;
}
export interface DecodeReport {
  invalidUtf8: number;
}
export interface PackedProtoBatch {
  readonly buffer: Uint8Array;
  readonly offsets: Uint32Array;
}
export interface Selection<T> {
  decode(bytes: Uint8Array, options?: DecodeOptions): T;
  decodeBatch(batch: PackedProtoBatch, options?: DecodeOptions): T[];
}
export interface Schema<T> {
  readonly fields: readonly FieldSpec[];
  encode(value: T, options?: EncodeOptions): Uint8Array;
  decode(bytes: Uint8Array, options?: DecodeOptions): T;
  encodedLength(value: T, options?: EncodeOptions): number;
  select<S>(
    selector: (fields: Selector<T>) => S,
  ): Selection<ResolveSelection<S>>;
}
const encoder = new TextEncoder();
export function writeUtf8(value: string, out: Uint8Array, at: number, byteLength: number): number {
  if (at < 0 || byteLength < 0 || at + byteLength > out.length)
    throw new RangeError("UTF-8 output range exceeds buffer");
  if (value.length === byteLength) {
    for (let index = 0; index < value.length; index++) out[at + index] = value.charCodeAt(index);
  } else {
    const { written } = encoder.encodeInto(value, out.subarray(at, at + byteLength));
    if (written !== byteLength) throw new RangeError("UTF-8 output size mismatch");
  }
  return at + byteLength;
}
export const utf8ByteLength = (
  value: string,
  strictUtf8 = true,
  fieldName?: string,
): number => {
  let length = value.length;
  for (let index = 0; index < value.length; index++) {
    const code = value.charCodeAt(index);
    if (code < 0x80) continue;
    else if (code < 0x800) length++;
    else if (code >= 0xd800 && code <= 0xdbff) {
      const next = value.charCodeAt(index + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        length += 2;
        index++;
      } else {
        if (strictUtf8)
          throw new ProtoDecodeError(
            "invalid_utf8",
            `unpaired surrogate${fieldName ? ` in ${fieldName}` : ""}`,
          );
        length += 2;
      }
    } else if (code >= 0xdc00 && code <= 0xdfff) {
      if (strictUtf8)
        throw new ProtoDecodeError(
          "invalid_utf8",
          `unpaired surrogate${fieldName ? ` in ${fieldName}` : ""}`,
        );
      length += 2;
    } else length += 2;
  }
  return length;
};
const wireType = (kind: ScalarKind): number =>
  kind === "string" || kind === "bytes" || kind === "message"
    ? 2
    : kind === "fixed64" || kind === "sfixed64" || kind === "double"
      ? 1
      : kind === "fixed32" || kind === "sfixed32" || kind === "float"
        ? 5
        : 0;
const isPackable = (kind: ScalarKind): boolean =>
  kind !== "string" && kind !== "bytes" && kind !== "message";
const zigzag = (value: bigint): bigint => (value << 1n) ^ (value >> 63n);
const unzigzag = (value: bigint): bigint => (value >> 1n) ^ -(value & 1n);
const asSigned = (value: bigint, bits: number): bigint =>
  BigInt.asIntN(bits, value);
const asUnsigned = (value: bigint, bits: number): bigint =>
  BigInt.asUintN(bits, value);
const toBigInt = (value: unknown, field: FieldSpec): bigint => {
  if (typeof value === "string" && value.trim() === "")
    throw new ProtoDecodeError("invalid_value", `empty string for ${field.name}`);
  return BigInt(value as bigint | number | string | boolean);
};
const toNumber = (value: unknown, field: FieldSpec): number => {
  if (typeof value === "string" && value.trim() === "")
    throw new ProtoDecodeError("invalid_value", `empty string for ${field.name}`);
  return Number(value);
};
const isDefaultValue = (field: FieldSpec, value: unknown): boolean => {
  switch (field.kind) {
    case "bool":
      return value === false;
    case "string":
      return value === "";
    case "bytes":
      return value instanceof Uint8Array && value.length === 0;
    case "enum":
    case "int32":
    case "sint32":
    case "uint32":
    case "fixed32":
    case "sfixed32":
    case "float":
    case "double":
      return value === 0;
    case "int64":
    case "sint64":
    case "uint64":
    case "fixed64":
    case "sfixed64":
      return value === 0n;
    default:
      return false;
  }
};
const shouldSkip = (
  field: FieldSpec,
  value: unknown,
  item: unknown,
): boolean => {
  if (item == null) return true;
  if (
    !field.oneof &&
    (field.default !== undefined || field.defaultValue !== undefined) &&
    typeof value === "object" &&
    value !== null &&
    !Object.hasOwn(value, field.name)
  )
    return true;
  return (
    field.explicit === false &&
    !field.repeated &&
    !field.map &&
    !field.oneof &&
    isDefaultValue(field, item)
  );
};
const valueVarint = (field: FieldSpec, value: unknown): bigint => {
  const n = typeof value === "bigint" ? value : toBigInt(value, field);
  if (field.kind === "sint32" || field.kind === "sint64") return zigzag(n);
  if (field.kind === "int32" || field.kind === "enum") return asUnsigned(n, 64);
  if (field.kind === "int64" || field.kind === "uint64")
    return asUnsigned(n, 64);
  if (field.kind === "uint32") return asUnsigned(n, 32);
  return n ? 1n : 0n;
};
export interface EncodeWriter {
  b: Uint8Array;
  p: number;
}
type EncodeIntoFn = (
  w: EncodeWriter,
  value: unknown,
  options: EncodeOptions,
) => void;
const encodeIntoRegistry = new WeakMap<object, EncodeIntoFn>();
export function registerEncodeInto<T>(
  schema: object,
  encodeInto: (w: EncodeWriter, value: T, options?: EncodeOptions) => void,
): void {
  encodeIntoRegistry.set(schema, encodeInto as unknown as EncodeIntoFn);
}
type RangeDecodeFn = (
  bytes: Uint8Array,
  start: number,
  end: number,
  options: DecodeOptions,
) => unknown;
const rangeDecodeRegistry = new WeakMap<object, RangeDecodeFn>();
export function registerRangeDecode<T>(
  schema: object,
  decodeRange: (
    bytes: Uint8Array,
    start: number,
    end: number,
    options?: DecodeOptions,
  ) => T,
): void {
  rangeDecodeRegistry.set(
    schema,
    decodeRange as unknown as RangeDecodeFn,
  );
}
let encodePool: Uint8Array | null = null;
const ensureWriter = (w: EncodeWriter, extra: number): void => {
  if (w.p + extra > w.b.length) {
    const grown = new Uint8Array(Math.max(w.b.length * 2, w.p + extra));
    grown.set(w.b.subarray(0, w.p));
    w.b = grown;
  }
};
const backpatchLength = (
  w: EncodeWriter,
  lenPos: number,
  payloadStart: number,
): void => {
  const payload = w.p - payloadStart;
  if (payload < 128) {
    w.b[lenPos] = payload;
    return;
  }
  const lengthBytes: number[] = [];
  encodeVarint(BigInt(payload), lengthBytes);
  ensureWriter(w, lengthBytes.length - 1);
  w.b.copyWithin(lenPos + lengthBytes.length, lenPos + 1, w.p);
  w.p += lengthBytes.length - 1;
  for (let i = 0; i < lengthBytes.length; i++) w.b[lenPos + i] = lengthBytes[i]!;
};

const writeVarintInto = (
  out: Uint8Array,
  at: number,
  value: bigint,
): number => {
  let current = BigInt.asUintN(64, value);
  while (current >= 128n) {
    out[at++] = Number(current & 127n) | 128;
    current >>= 7n;
  }
  out[at++] = Number(current);
  return at;
};
const writeU32VarintInto = (
  out: Uint8Array,
  at: number,
  value: number,
): number => {
  let current = value >>> 0;
  while (current >= 128) {
    out[at++] = (current & 127) | 128;
    current >>>= 7;
  }
  out[at++] = current;
  return at;
};
const scalarLength = (
  field: FieldSpec,
  value: unknown,
  options: EncodeOptions,
): number => {
  const type = wireType(field.kind);
  if (type === 0) return varintLength64(valueVarint(field, value));
  if (type === 1) {
    if (field.kind === "double") toNumber(value, field);
    else toBigInt(value, field);
    return 8;
  }
  if (type === 5) {
    toNumber(value, field);
    return 4;
  }
  if (field.kind === "bytes") {
    if (!(value instanceof Uint8Array))
      throw new ProtoDecodeError("invalid_bytes", field.name);
    return value.length;
  }
  if (field.kind === "string")
    return utf8ByteLength(
      value as string,
      options.strictUtf8 !== false,
      field.name,
    );
  if (!field.message)
    throw new ProtoDecodeError(
      "schema",
      `missing message schema for ${field.name}`,
    );
  return field.message.encodedLength(value as never, options);
};
const writeScalarValue = (
  w: EncodeWriter,
  field: FieldSpec,
  value: unknown,
  options: EncodeOptions,
  raw: boolean,
): void => {
  const type = wireType(field.kind);
  if (type === 0) {
    if (typeof value === "number" && Number.isInteger(value)) {
      if (field.kind === "uint32") {
        ensureWriter(w, 5);
        w.p = writeU32VarintInto(w.b, w.p, value >>> 0);
        return;
      }
      if (field.kind === "bool") {
        ensureWriter(w, 1);
        w.b[w.p++] = value !== 0 ? 1 : 0;
        return;
      }
      if (
        field.kind === "sint32" &&
        value >= -2147483648 &&
        value <= 2147483647
      ) {
        ensureWriter(w, 5);
        w.p = writeU32VarintInto(w.b, w.p, ((value << 1) ^ (value >> 31)) >>> 0);
        return;
      }
      if (
        (field.kind === "int32" || field.kind === "enum") &&
        value >= 0 &&
        value <= 4294967295
      ) {
        ensureWriter(w, 5);
        w.p = writeU32VarintInto(w.b, w.p, value);
        return;
      }
    }
    ensureWriter(w, 10);
    w.p = writeVarintInto(w.b, w.p, valueVarint(field, value));
    return;
  }
  if (type === 1) {
    ensureWriter(w, 8);
    const view = new DataView(w.b.buffer, w.b.byteOffset + w.p, 8);
    if (field.kind === "double")
      view.setFloat64(0, toNumber(value, field), true);
    else view.setBigUint64(0, asUnsigned(toBigInt(value, field), 64), true);
    w.p += 8;
    return;
  }
  if (type === 5) {
    ensureWriter(w, 4);
    const view = new DataView(w.b.buffer, w.b.byteOffset + w.p, 4);
    if (field.kind === "float")
      view.setFloat32(0, toNumber(value, field), true);
    else view.setUint32(0, toNumber(value, field) >>> 0, true);
    w.p += 4;
    return;
  }
  if (field.kind === "bytes") {
    if (!(value instanceof Uint8Array))
      throw new ProtoDecodeError("invalid_bytes", field.name);
    if (!raw) {
      ensureWriter(w, 5);
      w.p = writeU32VarintInto(w.b, w.p, value.length);
    }
    ensureWriter(w, value.length);
    w.b.set(value, w.p);
    w.p += value.length;
    return;
  }
  if (field.kind === "string") {
    const string = value as string;
    if (!raw && typeof value === "string") {
      const strict = options.strictUtf8 !== false;
      ensureWriter(w, string.length * 3 + 6);
      const lenPos = w.p++;
      const payloadStart = w.p;
      const out = w.b;
      let at = w.p;
      for (let i = 0; i < string.length; i++) {
        const code = string.charCodeAt(i);
        if (code < 0x80) {
          out[at++] = code;
        } else if (code < 0x800) {
          out[at++] = 0xc0 | (code >> 6);
          out[at++] = 0x80 | (code & 0x3f);
        } else if (code >= 0xd800 && code <= 0xdbff) {
          const next = string.charCodeAt(i + 1);
          if (next >= 0xdc00 && next <= 0xdfff) {
            const cp = 0x10000 + ((code - 0xd800) << 10) + (next - 0xdc00);
            out[at++] = 0xf0 | (cp >> 18);
            out[at++] = 0x80 | ((cp >> 12) & 0x3f);
            out[at++] = 0x80 | ((cp >> 6) & 0x3f);
            out[at++] = 0x80 | (cp & 0x3f);
            i++;
          } else if (strict) {
            throw new ProtoDecodeError(
              "invalid_utf8",
              `unpaired surrogate in ${field.name}`,
            );
          } else {
            out[at++] = 0xef;
            out[at++] = 0xbf;
            out[at++] = 0xbd;
          }
        } else if (code >= 0xdc00 && code <= 0xdfff) {
          if (strict) {
            throw new ProtoDecodeError(
              "invalid_utf8",
              `unpaired surrogate in ${field.name}`,
            );
          }
          out[at++] = 0xef;
          out[at++] = 0xbf;
          out[at++] = 0xbd;
        } else {
          out[at++] = 0xe0 | (code >> 12);
          out[at++] = 0x80 | ((code >> 6) & 0x3f);
          out[at++] = 0x80 | (code & 0x3f);
        }
      }
      w.p = at;
      backpatchLength(w, lenPos, payloadStart);
      return;
    }
    const byteLength = utf8ByteLength(
      string,
      options.strictUtf8 !== false,
      field.name,
    );
    if (!raw) {
      ensureWriter(w, 5);
      w.p = writeU32VarintInto(w.b, w.p, byteLength);
    }
    ensureWriter(w, byteLength);
    w.p = writeUtf8(string, w.b, w.p, byteLength);
    return;
  }
  if (!field.message)
    throw new ProtoDecodeError(
      "schema",
      `missing message schema for ${field.name}`,
    );
  const encodeInto = encodeIntoRegistry.get(field.message);
  if (!raw && !encodeInto) {
    const bytes = field.message.encode(value as never, options);
    ensureWriter(w, 5);
    w.p =
      bytes.length <= 0xffffffff
        ? writeU32VarintInto(w.b, w.p, bytes.length)
        : writeVarintInto(w.b, w.p, BigInt(bytes.length));
    ensureWriter(w, bytes.length);
    w.b.set(bytes, w.p);
    w.p += bytes.length;
    return;
  }
  if (!raw) {
    ensureWriter(w, 1);
    const lenPos = w.p++;
    const payloadStart = w.p;
    encodeInto!(w, value, options);
    backpatchLength(w, lenPos, payloadStart);
    return;
  }
  if (encodeInto) {
    encodeInto(w, value, options);
    return;
  }
  const bytes = field.message.encode(value as never, options);
  ensureWriter(w, bytes.length);
  w.b.set(bytes, w.p);
  w.p += bytes.length;
};
const fieldLength = (
  field: FieldSpec,
  value: unknown,
  options: EncodeOptions,
): number => {
  const type = wireType(field.kind);
  const payload = scalarLength(field, value, options);
  return (
    varintLength(((field.number << 3) | type) >>> 0) +
    (type === 2 ? varintLength(payload) : 0) +
    payload
  );
};
const writeField = (
  w: EncodeWriter,
  field: FieldSpec,
  value: unknown,
  options: EncodeOptions,
): void => {
  ensureWriter(w, 5);
  w.p = writeU32VarintInto(
    w.b,
    w.p,
    ((field.number << 3) | wireType(field.kind)) >>> 0,
  );
  writeScalarValue(w, field, value, options, false);
};
const packedLength = (
  field: FieldSpec,
  values: readonly unknown[],
  options: EncodeOptions,
): number => {
  const payload = values.reduce<number>(
    (sum, value) => sum + scalarLength(field, value, options),
    0,
  );
  return (
    varintLength(((field.number << 3) | 2) >>> 0) +
    varintLength(payload) +
    payload
  );
};
const writePacked = (
  w: EncodeWriter,
  field: FieldSpec,
  values: readonly unknown[],
  options: EncodeOptions,
): void => {
  ensureWriter(w, 5);
  w.p = writeU32VarintInto(w.b, w.p, ((field.number << 3) | 2) >>> 0);
  ensureWriter(w, 1);
  const lenPos = w.p++;
  const payloadStart = w.p;
  for (const value of values)
    writeScalarValue(w, field, value, options, true);
  backpatchLength(w, lenPos, payloadStart);
};
export const utf8Encoder = new TextEncoder();
export const readByte = (
  bytes: Uint8Array,
  state: { offset: number },
): number => {
  const byte = bytes[state.offset++];
  if (byte === undefined)
    throw new ProtoDecodeError("eof", "truncated protobuf varint");
  return byte;
};
export const readUint32Field = (
  bytes: Uint8Array,
  state: { offset: number },
): number => {
  let byte = readByte(bytes, state);
  let value = byte & 127;
  if (byte & 128) {
    byte = readByte(bytes, state);
    value |= (byte & 127) << 7;
    if (byte & 128) {
      byte = readByte(bytes, state);
      value |= (byte & 127) << 14;
      if (byte & 128) {
        byte = readByte(bytes, state);
        value |= (byte & 127) << 21;
        if (byte & 128) {
          byte = readByte(bytes, state);
          if (byte > 15)
            throw new ProtoDecodeError(
              "varint_overflow",
              "protobuf uint32 varint overflow",
            );
          value += (byte & 15) * 268435456;
          if (byte & 128)
            throw new ProtoDecodeError(
              "varint_overflow",
              "protobuf uint32 varint overflow",
            );
        }
      }
    }
  }
  return value >>> 0;
};
export const readUint64Field = (
  bytes: Uint8Array,
  state: { offset: number },
): bigint => {
  const byte = readByte(bytes, state);
  if ((byte & 128) === 0) return BigInt(byte);
  state.offset--;
  return BigInt.asUintN(64, readVarint(bytes, state));
};
const lossyUtf8Decoder = new TextDecoder("utf-8", { ignoreBOM: true });
const decodeString = (
  bytes: Uint8Array,
  start: number,
  end: number,
  report?: { invalidUtf8: number },
): string => {
  if (!report) return decodeUtf8(bytes, start, end, true);
  try {
    return decodeUtf8(bytes, start, end, true);
  } catch (error) {
    if (
      !report ||
      !(error instanceof ProtoDecodeError) ||
      error.code !== "invalid_utf8"
    )
      throw error;
    const text = lossyUtf8Decoder.decode(bytes.subarray(start, end));
    report.invalidUtf8 += text.split("�").length - 1;
    return text;
  }
};
export const readStringField = (
  bytes: Uint8Array,
  state: { offset: number },
  report?: { invalidUtf8: number },
): string => {
  const length = readLength32(bytes, state);
  const start = state.offset;
  state.offset += length;
  return decodeString(bytes, start, state.offset, report);
};
export const readPackedUint32Field = (
  bytes: Uint8Array,
  state: { offset: number },
  out: number[],
): void => {
  const length = readLength32(bytes, state);
  const end = state.offset + length;
  while (state.offset < end) out.push(readUint32Field(bytes, state));
  if (state.offset !== end)
    throw new ProtoDecodeError("length", "invalid packed field");
};
export const readPackedUint64Field = (
  bytes: Uint8Array,
  state: { offset: number },
  out: bigint[],
): void => {
  const length = readLength32(bytes, state);
  const end = state.offset + length;
  while (state.offset < end) out.push(readUint64Field(bytes, state));
  if (state.offset !== end)
    throw new ProtoDecodeError("length", "invalid packed field");
};
export const readPackedBoolField = (
  bytes: Uint8Array,
  state: { offset: number },
  out: boolean[],
): void => {
  const length = readLength32(bytes, state);
  const end = state.offset + length;
  while (state.offset < end) out.push(readVarint(bytes, state) !== 0n);
  if (state.offset !== end)
    throw new ProtoDecodeError("length", "invalid packed field");
};
export const beginMessage = (
  bytes: Uint8Array,
  state: { offset: number },
): number => {
  const length = readLength32(bytes, state);
  return state.offset + length;
};
function readValue(
  bytes: Uint8Array,
  state: { offset: number },
  field: FieldSpec,
  actual: number,
  expected: number,
  options: DecodeOptions,
): unknown {
  if (actual !== expected)
    throw new ProtoDecodeError(
      "wire_type",
      `field ${field.name} expects wire type ${expected}, got ${actual}`,
    );
  if (actual === 0) {
    const first = bytes[state.offset];
    if (first !== undefined && first < 128) {
      state.offset += 1;
      if (field.kind === "sint32" || field.kind === "sint64") {
        const decoded = (first >> 1) ^ -(first & 1);
        return field.kind === "sint64" ? BigInt(decoded) : decoded;
      }
      if (field.kind === "bool") return first !== 0;
      if (field.kind === "int64" || field.kind === "uint64")
        return BigInt(first);
      return first;
    }
    const raw = readVarint(bytes, state);
    const value =
      field.kind === "sint32" || field.kind === "sint64" ? unzigzag(raw) : raw;
    if (field.kind === "bool") return value !== 0n;
    if (
      field.kind === "int32" ||
      field.kind === "sint32" ||
      field.kind === "enum"
    )
      return Number(asSigned(value, 32));
    if (field.kind === "int64" || field.kind === "sint64")
      return asSigned(value, 64);
    if (field.kind === "uint64") return asUnsigned(value, 64);
    return Number(asUnsigned(value, 32));
  }
  if (actual === 2) {
    const length = readLength32(bytes, state);
    const start = state.offset;
    state.offset += length;
    if (field.kind === "bytes")
      return options.bytes === "copy"
        ? new Uint8Array(bytes.subarray(start, state.offset))
        : bytes.subarray(start, state.offset);
    if (field.kind === "string")
      return decodeString(bytes, start, state.offset, options.report);
    if (!field.message)
      throw new ProtoDecodeError(
        "schema",
        `missing message schema for ${field.name}`,
      );
    const decodeRange = rangeDecodeRegistry.get(field.message);
    if (decodeRange)
      return decodeRange(bytes, start, state.offset, options);
    return field.message.decode(bytes.subarray(start, state.offset), options);
  }
  if (actual === 1) {
    if (state.offset + 8 > bytes.length)
      throw new ProtoDecodeError("eof", "truncated fixed64");
    const view = new DataView(bytes.buffer, bytes.byteOffset + state.offset, 8);
    state.offset += 8;
    return field.kind === "double"
      ? view.getFloat64(0, true)
      : field.kind === "sfixed64"
        ? asSigned(view.getBigUint64(0, true), 64)
        : view.getBigUint64(0, true);
  }
  if (state.offset + 4 > bytes.length)
    throw new ProtoDecodeError("eof", "truncated fixed32");
  const view = new DataView(bytes.buffer, bytes.byteOffset + state.offset, 4);
  state.offset += 4;
  return field.kind === "float"
    ? view.getFloat32(0, true)
    : field.kind === "sfixed32"
      ? Number(asSigned(BigInt(view.getUint32(0, true)), 32))
      : view.getUint32(0, true);
}
const isMergeable = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" &&
  value !== null &&
  !(value instanceof Uint8Array) &&
  !Array.isArray(value);
export function mergeMessage<T>(base: T, incoming: unknown): T {
  if (!isMergeable(base) || !isMergeable(incoming)) return incoming as T;
  const out: Record<string, unknown> = { ...base };
  for (const [key, value] of Object.entries(incoming)) {
    const current = out[key];
    if (Array.isArray(current) && Array.isArray(value))
      out[key] = [...current, ...value];
    else if (isMergeable(current) && isMergeable(value))
      out[key] = mergeMessage(current, value);
    else out[key] = value;
  }
  return out as T;
}
export const packBatch = (
  messages: readonly Uint8Array[],
): PackedProtoBatch => {
  let total = 0;
  for (const message of messages) total += message.length;
  const buffer = new Uint8Array(total);
  const offsets = new Uint32Array(messages.length + 1);
  let at = 0;
  messages.forEach((message, index) => {
    buffer.set(message, at);
    offsets[index] = at;
    at += message.length;
  });
  offsets[messages.length] = at;
  return { buffer, offsets };
};
export function createSchema<T extends object>(
  specs: readonly FieldSpec[],
): Schema<T> {
  const byNumber = new Map(specs.map((field) => [field.number, field]));
  const maxFieldNumber = specs.reduce(
    (max, field) => Math.max(max, field.number),
    0,
  );
  const denseFields: (FieldSpec | undefined)[] | null =
    maxFieldNumber <= 4096 ? [] : null;
  const denseWire: number[] = [];
  const densePackable: boolean[] = [];
  if (denseFields) {
    for (const field of specs) {
      denseFields[field.number] = field;
      denseWire[field.number] = wireType(field.kind);
      densePackable[field.number] = isPackable(field.kind);
    }
  }
  const defaults: Record<string, unknown> = {};
  let hasRequired = false;
  for (const field of specs) {
    const materializedDefault = field.default ?? field.defaultValue;
    if (materializedDefault !== undefined)
      defaults[field.name] = materializedDefault;
    if (field.required) hasRequired = true;
  }
  const hasDefaults = Object.keys(defaults).length > 0;
  const mapKey = (
    kind: ScalarKind,
    key: string,
  ): string | number | bigint | boolean => {
    if (kind === "string") return key;
    if (kind === "bool") {
      if (key === "true") return true;
      if (key === "false") return false;
      throw new ProtoDecodeError("map_key", `invalid boolean map key ${key}`);
    }
    const signed =
      kind === "int32" ||
      kind === "sint32" ||
      kind === "sfixed32" ||
      kind === "int64" ||
      kind === "sint64" ||
      kind === "sfixed64";
    const bits = kind.endsWith("64") ? 64 : 32;
    if (!(signed ? /^-?(0|[1-9]\d*)$/ : /^(0|[1-9]\d*)$/).test(key))
      throw new ProtoDecodeError("map_key", `invalid ${kind} map key ${key}`);
    const value = BigInt(key);
    const min = signed ? -(1n << BigInt(bits - 1)) : 0n;
    const max = signed
      ? (1n << BigInt(bits - 1)) - 1n
      : (1n << BigInt(bits)) - 1n;
    if (value < min || value > max)
      throw new ProtoDecodeError(
        "map_key",
        `out-of-range ${kind} map key ${key}`,
      );
    return bits === 64 ? value : Number(value);
  };
  const defaultMapKey = (
    kind: ScalarKind,
  ): string | number | bigint | boolean => {
    if (kind === "string") return "";
    if (kind === "bool") return false;
    return kind.endsWith("64") ? 0n : 0;
  };
  const entriesFor = (field: FieldSpec, item: unknown): readonly unknown[] => {
    if (!field.map)
      return field.repeated ? (item as readonly unknown[]) : [item];
    if (!field.message || typeof item !== "object" || item === null)
      throw new ProtoDecodeError(
        "map",
        `map field ${field.name} requires an entry schema`,
      );
    const keyKind =
      field.mapKey ??
      field.message.fields.find((entry) => entry.number === 1)?.kind;
    if (!keyKind)
      throw new ProtoDecodeError(
        "map",
        `map field ${field.name} requires a key kind`,
      );
    return Object.entries(item as Record<string, unknown>).map(
      ([key, value]) => ({
        key: mapKey(keyKind, key),
        value,
      }),
    );
  };
  const encodedLength = (value: T, options: EncodeOptions = {}): number =>
    specs.reduce<number>((total, field) => {
      let item: unknown;
      if (field.oneof) {
        const wrapped = (value as Record<string, unknown>)[field.oneof] as
          | { case?: string; value?: unknown }
          | undefined;
        item = wrapped?.case === field.name ? wrapped.value : undefined;
      } else {
        item = (value as Record<string, unknown>)[field.name];
      }
      if (shouldSkip(field, value, item)) return total;
      if (field.packed && field.repeated)
        return (
          total + packedLength(field, item as readonly unknown[], options)
        );
      if (field.map)
        return (
          total +
          entriesFor(field, item).reduce<number>(
            (sum, entry) => sum + fieldLength(field, entry, options),
            0,
          )
        );
      if (field.repeated) {
        let sum = total;
        for (const entry of item as readonly unknown[])
          sum += fieldLength(field, entry, options);
        return sum;
      }
      return total + fieldLength(field, item, options);
    }, 0);
  const encodeIntoWriter = (
    w: EncodeWriter,
    value: T,
    options: EncodeOptions,
  ): void => {
    for (const field of specs) {
      let item: unknown;
      if (field.oneof) {
        const wrapped = (value as Record<string, unknown>)[field.oneof] as
          | { case?: string; value?: unknown }
          | undefined;
        item = wrapped?.case === field.name ? wrapped.value : undefined;
      } else {
        item = (value as Record<string, unknown>)[field.name];
      }
      if (shouldSkip(field, value, item)) continue;
      if (field.packed && field.repeated) {
        writePacked(w, field, item as readonly unknown[], options);
        continue;
      }
      if (field.map) {
        for (const entry of entriesFor(field, item))
          writeField(w, field, entry, options);
      } else if (field.repeated) {
        for (const entry of item as readonly unknown[])
          writeField(w, field, entry, options);
      } else {
        writeField(w, field, item, options);
      }
    }
  };
  const encode = (value: T, options: EncodeOptions = {}): Uint8Array => {
    const buffer = encodePool ?? new Uint8Array(1024);
    encodePool = null;
    const w: EncodeWriter = { b: buffer, p: 0 };
    try {
      encodeIntoWriter(w, value, options);
    } catch (error) {
      encodePool = w.b.length <= 65536 ? w.b : null;
      throw error;
    }
    const result = w.b.slice(0, w.p);
    encodePool = w.b.length <= 65536 ? w.b : null;
    return result;
  };
  const decodeRange = (
    bytes: Uint8Array,
    start: number,
    rangeEnd: number,
    options: DecodeOptions,
  ): T => {
    const result: Record<string, unknown> = hasDefaults
      ? Object.create(defaults)
      : {};
    const state = { offset: start };
    while (state.offset < rangeEnd) {
      const tagValue = readTag32(bytes, state);
      const number = tagValue >>> 3;
      const actual = tagValue & 7;
      const field = denseFields ? denseFields[number] : byNumber.get(number);
      if (!field) {
        skip(bytes, state, actual as WireType, 0, options.maxDepth ?? 64);
        continue;
      }
      const expectedWire = denseFields
        ? denseWire[number]!
        : wireType(field.kind);
      if (
        field.repeated &&
        (denseFields ? densePackable[number]! : isPackable(field.kind)) &&
        actual === 2
      ) {
        const packedLengthBytes = readLength32(bytes, state);
        const end = state.offset + packedLengthBytes;
        while (state.offset < end) {
          const item = readValue(
            bytes,
            state,
            field,
            expectedWire,
            expectedWire,
            options,
          );
          if (
            field.kind === "enum" &&
            field.closed &&
            field.enumValues &&
            !field.enumValues.includes(item as number)
          )
            continue;
          const list = (result[field.name] as unknown[] | undefined) ?? [];
          list.push(item);
          result[field.name] = list;
        }
        if (state.offset !== end)
          throw new ProtoDecodeError("length", "invalid packed field");
      } else {
        if (actual !== expectedWire) {
          if (field.kind === "enum" && field.closed)
            throw new ProtoDecodeError(
              "wire_type",
              `wire type mismatch for field ${field.name}: expected ${expectedWire}, got ${actual}`,
            );
          skip(bytes, state, actual as WireType, 0, options.maxDepth ?? 64);
          continue;
        }
        const item = readValue(bytes, state, field, actual, expectedWire, options);
        if (
          field.kind === "enum" &&
          field.closed &&
          field.enumValues &&
          !field.enumValues.includes(item as number)
        )
          continue;
        if (field.oneof) {
          result[field.oneof] = { case: field.name, value: item };
        } else if (field.map) {
          const entry = item as {
            key?: string | number | bigint | boolean;
            value?: unknown;
          };
          const map =
            (result[field.name] as Record<string, unknown> | undefined) ?? {};
          const keyKind =
            field.mapKey ??
            field.message?.fields.find((entry) => entry.number === 1)?.kind;
          if (!keyKind)
            throw new ProtoDecodeError(
              "map",
              `map field ${field.name} requires a key kind`,
            );
          map[String(entry.key ?? defaultMapKey(keyKind))] = entry.value;
          result[field.name] = map;
        } else if (field.repeated) {
          const list = (result[field.name] as unknown[] | undefined) ?? [];
          list.push(item);
          result[field.name] = list;
        } else if (field.kind === "message") {
          const existing = result[field.name];
          result[field.name] =
            existing === undefined ? item : mergeMessage(existing, item);
        } else result[field.name] = item;
      }
    }
    if (state.offset !== rangeEnd)
      throw new ProtoDecodeError("length", "invalid message length");
    if (hasRequired)
      for (const field of specs) {
        if (field.required && !Object.hasOwn(result, field.name))
          throw new ProtoDecodeError(
            "missing_required",
            `missing required '${field.name}'`,
          );
      }
    return result as T;
  };
  const decode = (bytes: Uint8Array, options: DecodeOptions = {}): T => {
    if (bytes.length > (options.maxBytes ?? 64 * 1024 * 1024))
      throw new SizeLimitError();
    return decodeRange(bytes, 0, bytes.length, options);
  };
  const select = <S>(
    selectorFn: (fields: Selector<T>) => S,
  ): Selection<ResolveSelection<S>> => {
    const make = (
      current: readonly FieldSpec[],
      path: readonly number[],
    ): unknown =>
      new Proxy(
        { path, __fieldRef: undefined },
        {
          get: (_target, property: string | symbol) => {
            if (property === "path" || property === "__fieldRef")
              return property === "path" ? path : undefined;
            const field = current.find(
              (candidate) => candidate.name === String(property),
            );
            return field
              ? make(field.message?.fields ?? [], [...path, field.number])
              : undefined;
          },
        },
      );
    const selected = selectorFn(make(specs, []) as Selector<T>);
    const paths = Object.entries(selected as Record<string, unknown>).map(
      ([name, value]) =>
        [name, ...((value as FieldRef<unknown>).path ?? [])] as readonly [
          string,
          ...number[],
        ],
    );
    return selection<ResolveSelection<S>>({ fields: specs, decode }, paths);
  };
  const schema: Schema<T> = { fields: specs, encode, decode, encodedLength, select };
  encodeIntoRegistry.set(schema, encodeIntoWriter as unknown as EncodeIntoFn);
  rangeDecodeRegistry.set(schema, decodeRange as unknown as RangeDecodeFn);
  return schema;
}
export interface SpecializedCodec<T> {
  encode(value: T, options?: EncodeOptions): Uint8Array;
  decode(bytes: Uint8Array, options?: DecodeOptions): T;
  encodedLength(value: T, options?: EncodeOptions): number;
  encodeInto?: (w: EncodeWriter, value: T, options?: EncodeOptions) => void;
  decodeRange?: (
    bytes: Uint8Array,
    start: number,
    end: number,
    options?: DecodeOptions,
  ) => T;
}
export function specializedSchema<T extends object>(
  specs: readonly FieldSpec[],
  codec: SpecializedCodec<T>,
): Schema<T> {
  const select = <S>(
    selectorFn: (fields: Selector<T>) => S,
  ): Selection<ResolveSelection<S>> => {
    const make = (
      current: readonly FieldSpec[],
      path: readonly number[],
    ): unknown =>
      new Proxy(
        { path, __fieldRef: undefined },
        {
          get: (_target, property: string | symbol) => {
            if (property === "path" || property === "__fieldRef")
              return property === "path" ? path : undefined;
            const field = current.find(
              (candidate) => candidate.name === String(property),
            );
            return field
              ? make(field.message?.fields ?? [], [...path, field.number])
              : undefined;
          },
        },
      );
    const selected = selectorFn(make(specs, []) as Selector<T>);
    const paths = Object.entries(selected as Record<string, unknown>).map(
      ([name, value]) =>
        [name, ...((value as FieldRef<unknown>).path ?? [])] as readonly [
          string,
          ...number[],
        ],
    );
    return selection<ResolveSelection<S>>(
      { fields: specs, decode: codec.decode },
      paths,
    );
  };
  const schema: Schema<T> = {
    fields: specs,
    encode: codec.encode,
    decode: codec.decode,
    encodedLength: codec.encodedLength,
    select,
  };
  if (codec.encodeInto)
    encodeIntoRegistry.set(
      schema,
      codec.encodeInto as unknown as EncodeIntoFn,
    );
  if (codec.decodeRange)
    rangeDecodeRegistry.set(
      schema,
      codec.decodeRange as unknown as RangeDecodeFn,
    );
  return schema;
}
interface SelectionNode {
  readonly fields: Map<number, SelectionField>;
  dense: (SelectionField | undefined)[] | null;
}

interface SelectionField {
  readonly field: FieldSpec;
  readonly outputs: SelectionOutput[];
  child?: SelectionNode;
}

interface SelectionOutput {
  readonly name: string;
  readonly repeated: boolean;
  readonly merge: boolean;
}

const makeSelectionNode = (): SelectionNode => ({
  fields: new Map(),
  dense: null,
});

const finalizeSelectionNode = (node: SelectionNode): void => {
  let max = -1;
  for (const fieldNumber of node.fields.keys())
    if (fieldNumber > max) max = fieldNumber;
  if (max >= 0 && max <= 1024) {
    const dense: (SelectionField | undefined)[] = new Array(max + 1);
    for (const [fieldNumber, selected] of node.fields)
      dense[fieldNumber] = selected;
    node.dense = dense;
  }
  for (const selected of node.fields.values())
    if (selected.child) finalizeSelectionNode(selected.child);
};

const setSelectedValue = (
  result: Record<string, unknown>,
  outputs: readonly SelectionOutput[],
  value: unknown,
): void => {
  for (const output of outputs) {
    if (output.repeated)
      ((result[output.name] as unknown[] | undefined) ??
        (result[output.name] = [])).push(
        value,
      );
    else if (output.merge)
      result[output.name] = mergeMessage(result[output.name], value);
    else result[output.name] = value;
  }
};

function decodeSelection(
  bytes: Uint8Array,
  start: number,
  rangeEnd: number,
  node: SelectionNode,
  options: DecodeOptions,
  result: Record<string, unknown>,
): Record<string, unknown> {
  const state = { offset: start };
  while (state.offset < rangeEnd) {
    const tag = readTag32(bytes, state);
    const number = tag >>> 3;
    const actual = tag & 7;
    const selected = node.dense
      ? node.dense[number]
      : node.fields.get(number);
    if (!selected) {
      skip(bytes, state, actual as WireType, 0, options.maxDepth ?? 64);
      continue;
    }
    const { field } = selected;
    if (
      field.repeated &&
      isPackable(field.kind) &&
      actual === 2
    ) {
      const end = state.offset + readLength32(bytes, state);
      while (state.offset < end) {
        const item = readValue(
          bytes,
          state,
          field,
          wireType(field.kind),
          wireType(field.kind),
          options,
        );
        const outputs = selected.outputs;
        if (outputs.length === 1 && !outputs[0]!.repeated && !outputs[0]!.merge)
          result[outputs[0]!.name] = item;
        else setSelectedValue(result, outputs, item);
      }
      if (state.offset !== end)
        throw new ProtoDecodeError("length", "invalid packed field");
      continue;
    }
    if (selected.child) {
      if (actual !== 2) {
        skip(bytes, state, actual as WireType, 0, options.maxDepth ?? 64);
        continue;
      }
      if (!field.message)
        throw new ProtoDecodeError(
          "schema",
          `missing message schema for ${field.name}`,
        );
      const length = readLength32(bytes, state);
      const childStart = state.offset;
      state.offset += length;
      if (selected.outputs.length > 0)
        setSelectedValue(
          result,
          selected.outputs,
          field.message.decode(
            bytes.subarray(childStart, childStart + length),
            options,
          ),
        );
      decodeSelection(
        bytes,
        childStart,
        childStart + length,
        selected.child,
        options,
        result,
      );
      continue;
    }
    if (actual !== wireType(field.kind)) {
      skip(bytes, state, actual as WireType, 0, options.maxDepth ?? 64);
      continue;
    }
    const value = readValue(
      bytes,
      state,
      field,
      actual,
      wireType(field.kind),
      options,
    );
    const outputs = selected.outputs;
    if (outputs.length === 1 && !outputs[0]!.repeated && !outputs[0]!.merge)
      result[outputs[0]!.name] = value;
    else setSelectedValue(result, outputs, value);
  }
  if (state.offset !== rangeEnd)
    throw new ProtoDecodeError("length", "invalid message length");
  return result;
}

export function selection<T>(
  schema: Pick<Schema<unknown>, "fields" | "decode">,
  wanted: readonly (readonly [string, ...number[]])[],
): Selection<T> {
  const root = makeSelectionNode();
  const names: string[] = [];
  for (const [name, ...path] of wanted) {
    names.push(name);
    let node = root;
    let fields = schema.fields;
    let repeated = false;
    for (let index = 0; index < path.length; index++) {
      const field = fields.find((candidate) => candidate.number === path[index]);
      if (!field) break;
      let selected = node.fields.get(field.number);
      if (!selected) {
        selected = { field, outputs: [] };
        node.fields.set(field.number, selected);
      }
      repeated ||= field.repeated === true;
      if (index === path.length - 1) {
        selected.outputs.push({
          name,
          repeated,
          merge:
            field.kind === "message" &&
            field.repeated !== true &&
            !field.map &&
            !field.oneof,
        });
        continue;
      }
      if (!field.message) break;
      selected.child ??= makeSelectionNode();
      node = selected.child;
      fields = field.message.fields;
    }
  }
  finalizeSelectionNode(root);
  const decodeRange = (
    bytes: Uint8Array,
    start: number,
    end: number,
    options?: DecodeOptions,
  ): T => {
    const resolved = options ?? {};
    if (end - start > (resolved.maxBytes ?? 64 * 1024 * 1024))
      throw new SizeLimitError();
    const result: Record<string, unknown> = {};
    for (const name of names) result[name] = undefined;
    return decodeSelection(bytes, start, end, root, resolved, result) as T;
  };
  const decode = (bytes: Uint8Array, options?: DecodeOptions): T =>
    decodeRange(bytes, 0, bytes.length, options);
  return {
    decode,
    decodeBatch: (batch, options) => {
      const length = batch.offsets.length - 1;
      const results = new Array<T>(length);
      for (let index = 0; index < length; index++)
        results[index] = decodeRange(
          batch.buffer,
          batch.offsets[index]!,
          batch.offsets[index + 1]!,
          options,
        );
      return results;
    },
  };
}
export function scan(
  bytes: Uint8Array,
  wanted: readonly number[],
): FieldSlice[] {
  const wantedSet = new Set(wanted);
  return fields(bytes).filter((field) => wantedSet.has(field.number));
}
export function patch(
  bytes: Uint8Array,
  changes: ReadonlyMap<number, Uint8Array | null>,
): Uint8Array {
  const original = fields(bytes);
  const seen = new Set<number>();
  let size = 0;
  for (const field of original) {
    const replacement = changes.get(field.number);
    if (replacement === null) continue;
    size += (replacement ?? bytes.subarray(field.start, field.end)).length;
    seen.add(field.number);
  }
  for (const [number, replacement] of changes)
    if (replacement && !seen.has(number)) size += replacement.length;
  const out = new Uint8Array(size);
  let at = 0;
  for (const field of original) {
    const replacement = changes.get(field.number);
    if (replacement === null) continue;
    const chosen = replacement ?? bytes.subarray(field.start, field.end);
    out.set(chosen, at);
    at += chosen.length;
  }
  for (const [number, replacement] of changes)
    if (replacement && !seen.has(number)) {
      out.set(replacement, at);
      at += replacement.length;
    }
  return out;
}
