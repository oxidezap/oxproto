#!/usr/bin/env node
// Conformance testee speaking delimited ConformanceRequest and
// ConformanceResponse frames on stdin and stdout.
//
// Reconstructed subset protocol: request fields are 1 protobuf_payload,
// 2 json_payload, 3 message_type and 5 requested_output_format. Response
// fields are 1 protobuf_payload, 3 parse_error, 4 serialize_error,
// 5 failure_set and 6 skipped. Supported message types are
// protobuf_test_messages.proto3.TestAllTypesProto3 (scalar, string, bytes,
// bool, enum, nested message, repeated and map_string_string fields) and
// conformance.FailureSet (repeated string failure). Anything outside the
// subset is answered with a skipped response.

import { createSchema, fields, type FieldSpec, type FieldSlice } from "../packages/proto/src/index.ts";
import {
  encodeVarint,
  ProtoDecodeError,
  readLength32,
  readVarint32,
} from "../packages/proto/src/wire.ts";

const nestedMessage = createSchema<{ a?: number }>([
  { number: 1, name: "a", kind: "int32" },
]);
const mapEntry = createSchema<{ key?: string; value?: string }>([
  { number: 1, name: "key", kind: "string" },
  { number: 2, name: "value", kind: "string" },
]);

const scalarSpecs: FieldSpec[] = [
  { number: 1, name: "optional_int32", kind: "int32" },
  { number: 2, name: "optional_int64", kind: "int64" },
  { number: 3, name: "optional_uint32", kind: "uint32" },
  { number: 4, name: "optional_uint64", kind: "uint64" },
  { number: 5, name: "optional_sint32", kind: "sint32" },
  { number: 6, name: "optional_sint64", kind: "sint64" },
  { number: 7, name: "optional_fixed32", kind: "fixed32" },
  { number: 8, name: "optional_fixed64", kind: "fixed64" },
  { number: 9, name: "optional_sfixed32", kind: "sfixed32" },
  { number: 10, name: "optional_sfixed64", kind: "sfixed64" },
  { number: 11, name: "optional_float", kind: "float" },
  { number: 12, name: "optional_double", kind: "double" },
  { number: 13, name: "optional_bool", kind: "bool" },
  { number: 14, name: "optional_string", kind: "string" },
  { number: 15, name: "optional_bytes", kind: "bytes" },
  { number: 16, name: "optional_nested_message", kind: "message", message: nestedMessage },
  { number: 19, name: "optional_nested_enum", kind: "enum" },
  { number: 31, name: "repeated_int32", kind: "int32", repeated: true, packed: true },
  { number: 32, name: "repeated_int64", kind: "int64", repeated: true, packed: true },
  { number: 33, name: "repeated_uint32", kind: "uint32", repeated: true, packed: true },
  { number: 34, name: "repeated_uint64", kind: "uint64", repeated: true, packed: true },
  { number: 35, name: "repeated_sint32", kind: "sint32", repeated: true, packed: true },
  { number: 36, name: "repeated_sint64", kind: "sint64", repeated: true, packed: true },
  { number: 37, name: "repeated_fixed32", kind: "fixed32", repeated: true, packed: true },
  { number: 38, name: "repeated_fixed64", kind: "fixed64", repeated: true, packed: true },
  { number: 39, name: "repeated_sfixed32", kind: "sfixed32", repeated: true, packed: true },
  { number: 40, name: "repeated_sfixed64", kind: "sfixed64", repeated: true, packed: true },
  { number: 41, name: "repeated_float", kind: "float", repeated: true, packed: true },
  { number: 42, name: "repeated_double", kind: "double", repeated: true, packed: true },
  { number: 43, name: "repeated_bool", kind: "bool", repeated: true, packed: true },
  { number: 44, name: "repeated_string", kind: "string", repeated: true },
  { number: 45, name: "repeated_bytes", kind: "bytes", repeated: true },
  { number: 46, name: "repeated_nested_message", kind: "message", message: nestedMessage, repeated: true },
  { number: 49, name: "repeated_nested_enum", kind: "enum", repeated: true, packed: true },
  { number: 112, name: "map_string_string", kind: "message", message: mapEntry, map: true, mapKey: "string" },
];
const testAllTypes = createSchema<Record<string, unknown>>(scalarSpecs);
const supportedFields = new Set(scalarSpecs.map((spec) => spec.number));
const failureSet = createSchema<{ failure?: string[] }>([
  { number: 1, name: "failure", kind: "string", repeated: true },
]);

const lenField = (field: number, body: Uint8Array): Uint8Array => {
  const head: number[] = [];
  encodeVarint(BigInt(field * 8 + 2), head);
  encodeVarint(BigInt(body.length), head);
  const out = new Uint8Array(head.length + body.length);
  out.set(head);
  out.set(body, head.length);
  return out;
};
const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

interface Request {
  readonly payload: Uint8Array | undefined;
  readonly json: string | undefined;
  readonly messageType: string;
  readonly outputFormat: number;
}

function lengthDelimited(bytes: Uint8Array, slice: FieldSlice): Uint8Array {
  const state = { offset: slice.valueStart };
  const length = readLength32(bytes, state);
  return bytes.slice(state.offset, state.offset + length);
}

function parseRequest(bytes: Uint8Array): Request {
  let payload: Uint8Array | undefined;
  let json: string | undefined;
  let messageType = "";
  let outputFormat = 0;
  for (const slice of fields(bytes)) {
    if (slice.number === 1 && slice.type === 2) {
      payload = lengthDelimited(bytes, slice);
    } else if (slice.number === 2 && slice.type === 2) {
      json = textDecoder.decode(lengthDelimited(bytes, slice));
    } else if (slice.number === 3 && slice.type === 2) {
      messageType = textDecoder.decode(lengthDelimited(bytes, slice));
    } else if (slice.number === 5 && slice.type === 0) {
      const state = { offset: slice.valueStart };
      outputFormat = readVarint32(bytes, state);
    }
  }
  return { payload, json, messageType, outputFormat };
}

function handle(requestBytes: Uint8Array): Uint8Array {
  let request: Request;
  try {
    request = parseRequest(requestBytes);
  } catch (error) {
    if (error instanceof ProtoDecodeError)
      return lenField(3, textEncoder.encode(error.message));
    throw error;
  }
  const skipped = (reason: string): Uint8Array =>
    lenField(6, textEncoder.encode(reason));
  if (request.json !== undefined)
    return skipped("JSON payloads are not supported by this testee");
  if (request.outputFormat !== 0 && request.outputFormat !== 1)
    return skipped("requested output format is not PROTOBUF");
  const payload = request.payload ?? new Uint8Array(0);
  const isFailureSet = request.messageType === "conformance.FailureSet";
  const isTestAllTypes =
    request.messageType === "" ||
    request.messageType ===
      "protobuf_test_messages.proto3.TestAllTypesProto3";
  if (!isFailureSet && !isTestAllTypes)
    return skipped(`unsupported message type ${request.messageType}`);
  const schema = isFailureSet ? failureSet : testAllTypes;
  try {
    if (!isFailureSet) {
      for (const slice of fields(payload)) {
        if (!supportedFields.has(slice.number))
          return skipped(
            `field ${slice.number} is outside the supported TestAllTypesProto3 subset`,
          );
      }
    }
    const decoded = schema.decode(payload) as Record<string, unknown>;
    try {
      return lenField(1, schema.encode(decoded as never));
    } catch (error) {
      return lenField(
        4,
        textEncoder.encode(
          error instanceof Error ? error.message : String(error),
        ),
      );
    }
  } catch (error) {
    if (error instanceof ProtoDecodeError)
      return lenField(3, textEncoder.encode(error.message));
    throw error;
  }
}

let buffer = new Uint8Array(0);
process.stdin.on("data", (chunk: Buffer) => {
  const merged = new Uint8Array(buffer.length + chunk.length);
  merged.set(buffer);
  merged.set(chunk, buffer.length);
  buffer = merged;
  for (;;) {
    let length = 0;
    let shift = 0;
    let at = 0;
    for (;;) {
      if (at >= buffer.length) return;
      const byte = buffer[at]!;
      at += 1;
      length |= (byte & 127) << shift;
      if ((byte & 128) === 0) break;
      shift += 7;
      if (shift > 28) throw new Error("frame length overflow");
    }
    if (buffer.length - at < length) return;
    const frame = buffer.subarray(at, at + length);
    buffer = buffer.slice(at + length);
    const response = handle(frame);
    const prefix: number[] = [];
    encodeVarint(BigInt(response.length), prefix);
    process.stdout.write(Uint8Array.from([...prefix, ...response]));
  }
});
