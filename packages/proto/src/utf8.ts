import { ProtoDecodeError, readLength32 } from "./wire.ts";

const decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });

// Node decodes multibyte UTF-8 through Buffer about 1.5x faster than
// TextDecoder on the utf8 benchmark strings. Buffer.prototype.toString
// accepts a plain Uint8Array receiver, so no per-call wrapping is needed.
// Probed once at load. Any mismatch falls back to TextDecoder.
const bufferToString = (() => {
  try {
    if (typeof Buffer === "undefined") return null;
    const probe = new Uint8Array([0x61, 0xc3, 0xa7]);
    if (Buffer.prototype.toString.call(probe, "utf8", 0, 3) !== "aç") return null;
    const toString = Buffer.prototype.toString as (
      this: Uint8Array,
      encoding: string,
      start: number,
      end: number,
    ) => string;
    return (bytes: Uint8Array, start: number, end: number): string =>
      toString.call(bytes, "utf8", start, end);
  } catch {
    return null;
  }
})();

function decodeSlow(
  bytes: Uint8Array,
  start: number,
  end: number,
): string {
  if (bufferToString !== null) {
    const text = bufferToString(bytes, start, end);
    // Buffer emits U+FFFD for malformed input instead of throwing.
    // Strings without that character skip validation. The rare hit
    // replays the fatal TextDecoder to throw invalid_utf8 or confirm
    // a legitimate U+FFFD.
    if (!text.includes("\uFFFD")) return text;
  }
  try {
    return decoder.decode(bytes.subarray(start, end));
  } catch {
    throw new ProtoDecodeError("invalid_utf8", "invalid UTF-8 string");
  }
}

function decodeUtf8Range(
  bytes: Uint8Array,
  start: number,
  end: number,
): string {
  if (end - start <= 32) {
    let value = "";
    let at = start;
    for (; at + 8 <= end; at += 8) {
      const a = bytes[at]!,
        b = bytes[at + 1]!,
        c = bytes[at + 2]!,
        d = bytes[at + 3]!;
      const e = bytes[at + 4]!,
        f = bytes[at + 5]!,
        g = bytes[at + 6]!,
        h = bytes[at + 7]!;
      if ((a | b | c | d | e | f | g | h) >= 128) break;
      value += String.fromCharCode(a, b, c, d, e, f, g, h);
    }
    for (; at < end; at++) {
      const byte = bytes[at]!;
      if (byte >= 128) break;
      value += String.fromCharCode(byte);
    }
    if (at === end) return value;
  }
  return decodeSlow(bytes, start, end);
}

export function decodeUtf8(
  bytes: Uint8Array,
  start: number,
  end: number,
): string {
  if (
    !Number.isInteger(start) ||
    !Number.isInteger(end) ||
    start < 0 ||
    end < start ||
    end > bytes.length
  )
    throw new ProtoDecodeError("eof", "invalid UTF-8 input range");
  return decodeUtf8Range(bytes, start, end);
}

// Reads one length-delimited string field in a single call, so generated
// decoders keep every string case to one runtime call.
export function readString(
  bytes: Uint8Array,
  state: { offset: number },
): string {
  const length = readLength32(bytes, state);
  const start = state.offset;
  state.offset += length;
  return decodeUtf8Range(bytes, start, state.offset);
}
