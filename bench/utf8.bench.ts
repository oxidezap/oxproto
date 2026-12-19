import { describe, test } from "vitest";
import { memoryMode, options, repeat } from "./options.ts";
import { decodeUtf8, readString } from "../packages/proto/src/utf8.ts";
import { utf8ByteLength, writeUtf8 } from "../packages/proto/src/index.ts";
import { encodeVarint } from "../packages/proto/src/wire.ts";
import { values } from "../benches/backends/common.ts";

const text = values.utf8.text;
const encoded = new TextEncoder().encode(text);
const scratch = new Uint8Array(utf8ByteLength(text));
const lengthBytes: number[] = [];
encodeVarint(BigInt(encoded.length), lengthBytes);
const lengthPrefixed = Uint8Array.from([...lengthBytes, ...encoded]);

let sink: unknown;
describe("utf8", () => {
  test.skipIf(memoryMode)("decodeUtf8 (mixed fixture text)", async ({ bench }) => {
    await bench("decodeUtf8 (mixed fixture text)", () => {
      repeat(() => {
        sink = decodeUtf8(encoded, 0, encoded.length);
      });
    }).run(options);
  });

  test.skipIf(memoryMode)("decodeUtf8 (short ASCII)", async ({ bench }) => {
    const short = new TextEncoder().encode("benchmark");
    await bench("decodeUtf8 (short ASCII)", () => {
      repeat(() => {
        sink = decodeUtf8(short, 0, short.length);
      });
    }).run(options);
  });

  test.skipIf(memoryMode)("readString (mixed fixture text)", async ({ bench }) => {
    await bench("readString (mixed fixture text)", () => {
      repeat(() => {
        sink = readString(lengthPrefixed, { offset: 0 });
      });
    }).run(options);
  });

  test.skipIf(memoryMode)("utf8ByteLength (mixed fixture text)", async ({ bench }) => {
    await bench("utf8ByteLength (mixed fixture text)", () => {
      repeat(() => {
        sink = utf8ByteLength(text);
      });
    }).run(options);
  });

  test("writeUtf8 (mixed fixture text)", async ({ bench }) => {
    await bench("writeUtf8 (mixed fixture text)", () => {
      repeat(() => {
        sink = writeUtf8(text, scratch, 0, scratch.length);
      });
    }).run(options);
  });
});
void sink;
