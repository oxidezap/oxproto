import { describe, test } from "vitest";
import { memoryMode, options, repeat } from "./options.ts";
import {
  encodeVarint,
  readVarint,
  readVarint32,
  varintLength,
  varintLength64,
} from "../packages/proto/src/wire.ts";

const values32 = [0, 1, 127, 128, 300, 16384, 2097152, 268435456, 4294967295];
const values64 = values32.map((value) => BigInt(value));
const varintBytes = Uint8Array.from([0x96, 0x01]);
const scratch: number[] = [];

let sink: unknown;
describe("varint", () => {
  test.skipIf(memoryMode)("readVarint (two bytes)", async ({ bench }) => {
    await bench("readVarint (two bytes)", () => {
      repeat(() => {
        sink = readVarint(varintBytes, { offset: 0 });
      });
    }).run(options);
  });

  test.skipIf(memoryMode)("readVarint32 (two bytes)", async ({ bench }) => {
    await bench("readVarint32 (two bytes)", () => {
      repeat(() => {
        sink = readVarint32(varintBytes, { offset: 0 });
      });
    }).run(options);
  });

  test.skipIf(memoryMode)("encodeVarint (300)", async ({ bench }) => {
    await bench("encodeVarint (300)", () => {
      repeat(() => {
        scratch.length = 0;
        encodeVarint(300n, scratch);
        sink = scratch.length;
      });
    }).run(options);
  });

  test.skipIf(memoryMode)("varintLength (boundary sweep)", async ({ bench }) => {
    await bench("varintLength (boundary sweep)", () => {
      repeat(() => {
        let total = 0;
        for (const value of values32) total += varintLength(value);
        sink = total;
      });
    }).run(options);
  });

  test.skipIf(memoryMode)("varintLength64 (boundary sweep)", async ({ bench }) => {
    await bench("varintLength64 (boundary sweep)", () => {
      repeat(() => {
        let total = 0;
        for (const value of values64) total += varintLength64(value);
        sink = total;
      });
    }).run(options);
  });
});
void sink;
