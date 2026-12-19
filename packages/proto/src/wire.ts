export type WireType = 0 | 1 | 2 | 3 | 4 | 5;
export class ProtoDecodeError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = "ProtoDecodeError";
    this.code = code;
  }
}
export class InvalidWireTypeError extends ProtoDecodeError {
  constructor(type: number) {
    super("invalid_wire_type", `invalid protobuf wire type ${type}`);
  }
}
export class SizeLimitError extends ProtoDecodeError {
  constructor() {
    super("size_limit", "protobuf size limit exceeded");
  }
}
export class RecursionLimitError extends ProtoDecodeError {
  constructor() {
    super("recursion_limit", "protobuf recursion limit exceeded");
  }
}

export function readVarint(
  bytes: Uint8Array,
  state: { offset: number },
): bigint {
  let lo = 0;
  for (let i = 0; i < 4; i++) {
    const byte = bytes[state.offset++];
    if (byte === undefined)
      throw new ProtoDecodeError("eof", "truncated protobuf varint");
    lo |= (byte & 127) << (i * 7);
    if ((byte & 128) === 0) return BigInt(lo >>> 0);
  }
  const fifth = bytes[state.offset++];
  if (fifth === undefined)
    throw new ProtoDecodeError("eof", "truncated protobuf varint");
  lo |= (fifth & 127) << 28;
  let hi = (fifth & 127) >> 4;
  if ((fifth & 128) === 0)
    return BigInt(hi >>> 0) * 4294967296n + BigInt(lo >>> 0);
  for (let i = 0; i < 4; i++) {
    const byte = bytes[state.offset++];
    if (byte === undefined)
      throw new ProtoDecodeError("eof", "truncated protobuf varint");
    hi |= (byte & 127) << (i * 7 + 3);
    if ((byte & 128) === 0)
      return BigInt(hi >>> 0) * 4294967296n + BigInt(lo >>> 0);
  }
  const last = bytes[state.offset++];
  if (last === undefined)
    throw new ProtoDecodeError("eof", "truncated protobuf varint");
  if (last > 1)
    throw new ProtoDecodeError("varint_overflow", "protobuf varint overflow");
  hi |= (last & 1) << 31;
  return BigInt(hi >>> 0) * 4294967296n + BigInt(lo >>> 0);
}
export function readVarint32(
  bytes: Uint8Array,
  state: { offset: number },
): number {
  let value = 0;
  for (let shift = 0; shift < 35; shift += 7) {
    const byte = bytes[state.offset++];
    if (byte === undefined)
      throw new ProtoDecodeError("eof", "truncated protobuf varint");
    if (shift === 28 && byte > 15)
      throw new ProtoDecodeError(
        "varint_overflow",
        "protobuf uint32 varint overflow",
      );
    value |= (byte & 127) << shift;
    if ((byte & 128) === 0) return value >>> 0;
  }
  throw new ProtoDecodeError(
    "varint_overflow",
    "protobuf uint32 varint overflow",
  );
}
export function readTag32(
  bytes: Uint8Array,
  state: { offset: number },
): number {
  const tag = readVarint32(bytes, state);
  if (tag >>> 3 === 0 || (tag & 7) > 5)
    throw new ProtoDecodeError("invalid_tag", "invalid protobuf field tag");
  return tag;
}
export function readLength32(
  bytes: Uint8Array,
  state: { offset: number },
): number {
  const length = readVarint32(bytes, state);
  if (state.offset + length > bytes.length)
    throw new ProtoDecodeError("eof", "truncated protobuf field");
  return length;
}
export function skip(
  bytes: Uint8Array,
  state: { offset: number },
  type: WireType,
  depth = 0,
  maxDepth = 64,
): void {
  if (depth > maxDepth) throw new RecursionLimitError();
  switch (type) {
    case 0: {
      let shift = 0;
      for (;;) {
        const byte = bytes[state.offset++];
        if (byte === undefined)
          throw new ProtoDecodeError("eof", "truncated protobuf varint");
        if (shift === 63 && byte > 1)
          throw new ProtoDecodeError(
            "varint_overflow",
            "protobuf varint overflow",
          );
        if ((byte & 128) === 0) break;
        shift += 7;
        if (shift > 63)
          throw new ProtoDecodeError(
            "varint_overflow",
            "protobuf varint overflow",
          );
      }
      return;
    }
    case 1:
      state.offset += 8;
      break;
    case 2: {
      const n = readLength32(bytes, state);
      state.offset += n;
      break;
    }
    case 5:
      state.offset += 4;
      break;
    default:
      throw new InvalidWireTypeError(type);
  }
  if (state.offset > bytes.length)
    throw new ProtoDecodeError("eof", "truncated protobuf field");
}
export interface FieldSlice {
  readonly number: number;
  readonly type: WireType;
  readonly start: number;
  readonly end: number;
  readonly valueStart: number;
}
export function fields(
  bytes: Uint8Array,
  maxBytes = 64 * 1024 * 1024,
): FieldSlice[] {
  if (bytes.byteLength > maxBytes) throw new SizeLimitError();
  const result: FieldSlice[] = [];
  const state = { offset: 0 };
  while (state.offset < bytes.length) {
    const start = state.offset;
    const tag = readTag32(bytes, state);
    const number = tag >>> 3;
    const type = (tag & 7) as WireType;
    const valueStart = state.offset;
    skip(bytes, state, type);
    result.push({ number, type, start, end: state.offset, valueStart });
  }
  return result;
}
export function encodeVarint(value: bigint, output: number[]): void {
  let current = BigInt.asUintN(64, value);
  while (current >= 128n) {
    output.push(Number(current & 127n) | 128);
    current >>= 7n;
  }
  output.push(Number(current));
}
export function varintLength(value: number): number {
  return value < 128
    ? 1
    : value < 16384
      ? 2
      : value < 2097152
        ? 3
        : value < 268435456
          ? 4
          : value < 34359738368
            ? 5
            : value < 4398046511104
              ? 6
              : value < 562949953421312
                ? 7
                : value < 72057594037927936
                  ? 8
                  : value < 9223372036854775808
                    ? 9
                    : 10;
}
export function varintLength64(value: bigint): number {
  const current = BigInt.asUintN(64, value);
  return current < 128n
    ? 1
    : current < 16384n
      ? 2
      : current < 2097152n
        ? 3
        : current < 268435456n
          ? 4
          : current < 34359738368n
            ? 5
            : current < 4398046511104n
              ? 6
              : current < 562949953421312n
                ? 7
                : current < 72057594037927936n
                  ? 8
                  : current < 9223372036854775808n
                    ? 9
                    : 10;
}
