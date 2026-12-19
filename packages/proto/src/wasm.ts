import { readTag32, skip } from "./wire.ts";
export interface OxprotoWasm {
  readonly memory: WebAssembly.Memory;
  readonly alloc: (size: number) => number;
  readonly reset: () => void;
  readonly memory_used: () => number;
  readonly scan_batch: (
    input: number,
    inputLength: number,
    wanted: number,
    wantedLength: number,
    output: number,
    outputLength: number,
  ) => number;
}
export async function loadWasm(source: Response | BufferSource | URL): Promise<OxprotoWasm> {
  const result =
    source instanceof URL
      ? await WebAssembly.instantiateStreaming(fetch(source), {})
      : await WebAssembly.instantiate(source, {});
  const instance = "instance" in result ? result.instance : result;
  return instance.exports as unknown as OxprotoWasm;
}
export interface WasmScanResult { readonly count: number; readonly records: Uint32Array; readonly bytesUsed: number; }
const normalizeWanted = (wanted: readonly number[]): Uint32Array => Uint32Array.from([...new Set(wanted)].sort((left, right) => left - right));
export const WASM_SCAN_MIN_MESSAGES = 128;
export const WASM_SCAN_MIN_BYTES = 1_048_576;

export function shouldUseWasmBatchScan(batch: { readonly buffer: Uint8Array; readonly offsets: Uint32Array }): boolean {
  return batch.offsets.length - 1 >= WASM_SCAN_MIN_MESSAGES && batch.buffer.length >= WASM_SCAN_MIN_BYTES;
}

const shortDelimitedSkip = (
  bytes: Uint8Array,
  offset: number,
  cutoff: number,
): number | null => {
  let tag = 0;
  let at = offset;
  for (let i = 0; i < 3; i++) {
    const byte = bytes[at];
    if (byte === undefined) return null;
    at += 1;
    tag |= (byte & 127) << (i * 7);
    if ((byte & 128) === 0) break;
    if (i === 2) return null;
  }
  if ((tag & 7) !== 2) return null;
  const number = tag >>> 3;
  if (number === 0 || number <= cutoff) return null;
  const length = bytes[at];
  if (length === undefined || length >= 128) return null;
  const width = at - offset + 1 + length;
  return offset + width <= bytes.length ? width : null;
};

export function scanBatchPortable(batch: { readonly buffer: Uint8Array; readonly offsets: Uint32Array }, wanted: readonly number[]): WasmScanResult {
  if (batch.offsets.length < 2) throw new RangeError("batch requires at least one message offset");
  const normalized = normalizeWanted(wanted);
  if (normalized.some((number) => number === 0)) throw new RangeError("field numbers must be positive");
  const wantedSet = new Set(normalized);
  const records: number[] = [];
  const packedHeaderLength = 4 + batch.offsets.byteLength;
  for (let message = 0; message < batch.offsets.length - 1; message++) {
    const start = batch.offsets[message]!;
    const end = batch.offsets[message + 1]!;
    const bytes = batch.buffer.subarray(start, end);
    const state = { offset: 0 };
    const cutoff = normalized.length ? normalized[normalized.length - 1]! : 0;
    while (state.offset < bytes.length) {
      const skipped = shortDelimitedSkip(bytes, state.offset, cutoff);
      if (skipped !== null) {
        state.offset += skipped;
        continue;
      }
      const tag = readTag32(bytes, state);
      const number = tag >>> 3;
      const valueStart = state.offset;
      skip(bytes, state, (tag & 7) as never, 0, 64);
      if (wantedSet.has(number))
        records.push(number, packedHeaderLength + start + valueStart, packedHeaderLength + start + state.offset);
    }
  }
  return { count: records.length / 3, records: Uint32Array.from(records), bytesUsed: 0 };
}

export function scanBatch(wasm: OxprotoWasm | undefined, batch: { readonly buffer: Uint8Array; readonly offsets: Uint32Array }, wanted: readonly number[]): WasmScanResult {
  return wasm && shouldUseWasmBatchScan(batch)
    ? scanBatchWasm(wasm, batch, wanted)
    : scanBatchPortable(batch, wanted);
}

export function scanBatchWasm(wasm: OxprotoWasm, batch: { readonly buffer: Uint8Array; readonly offsets: Uint32Array }, wanted: readonly number[]): WasmScanResult {
  if (batch.offsets.length < 2) throw new RangeError("batch requires at least one message offset");
  const normalized = normalizeWanted(wanted);
  if (normalized.some((number) => number === 0)) throw new RangeError("field numbers must be positive");
  const packed = new Uint8Array(4 + batch.offsets.byteLength);
  new DataView(packed.buffer).setUint32(0, batch.offsets.length - 1, true);
  const offsets = new Uint32Array(packed.buffer, 4, batch.offsets.length);
  batch.offsets.forEach((offset, index) => offsets[index] = offset + packed.length);
  const input = new Uint8Array(packed.length + batch.buffer.length);
  input.set(packed);
  input.set(batch.buffer, packed.length);
  let recordCapacity = Math.max(1, (batch.offsets.length - 1) * Math.max(1, normalized.length));
  for (;;) {
    wasm.reset();
    const inputPtr = wasm.alloc(input.length);
    const wantedPtr = wasm.alloc(normalized.byteLength);
    const outputCapacity = 4 + recordCapacity * 12;
    const outputPtr = wasm.alloc(outputCapacity);
    if (!inputPtr || !wantedPtr || !outputPtr) throw new RangeError("WASM arena exhausted");
    const memory = new Uint8Array(wasm.memory.buffer);
    memory.set(input, inputPtr);
    memory.set(new Uint8Array(normalized.buffer), wantedPtr);
    const count = wasm.scan_batch(inputPtr, input.length, wantedPtr, normalized.length, outputPtr, outputCapacity);
    if (count <= -5) { recordCapacity = -4 - count; continue; }
    if (count < 0) throw new RangeError(`WASM scan failed with code ${count}`);
    const records = new Uint32Array(wasm.memory.buffer, outputPtr + 4, count * 3);
    return { count, records: records.slice(), bytesUsed: wasm.memory_used() };
  }
}
