import { describe, test } from "vitest";
import { memoryMode, options, repeat } from "./options.ts";
import { Large } from "../packages/benchmark-fixtures/generated/scenarios.ts";
import { WebMessageInfo } from "../packages/benchmark-fixtures/generated/whatsapp.ts";
import {
  fields,
  packBatch,
  scan,
  scanBatchPortable,
} from "../packages/proto/src/index.ts";
import { values } from "../benches/backends/common.ts";

const whatsappBytes = WebMessageInfo.encode({
  key: {
    remoteJid: "120363401234567890@g.us",
    fromMe: true,
    id: "3EB0A7F1C2D34E5F6789",
    participant: "15551234567@s.whatsapp.net",
  },
  message: {
    extendedTextMessage: {
      text: "A reproducible WhatsApp-shaped benchmark message with a link preview.",
      matchedText: "https://example.test/oxproto",
      jpegThumbnail: Uint8Array.from({ length: 4096 }, (_, i) => i % 251),
      contextInfo: {
        stanzaId: "3EB0A7F1C2D34E5F6788",
        participant: "15557654321@s.whatsapp.net",
        remoteJid: "120363040237990503@g.us",
      },
      doNotPlayInline: true,
      thumbnailHeight: 720,
      thumbnailWidth: 1280,
    },
  },
  messageTimestamp: 1725000000n,
  status: 3,
  participant: "15557654321@s.whatsapp.net",
  messageC2STimestamp: 1725000001n,
});

const encodeVarintForTest = (value: number): number[] => {
  const out: number[] = [];
  let current = value;
  while (current >= 128) {
    out.push((current & 127) | 128);
    current = Math.floor(current / 128);
  }
  out.push(current);
  return out;
};
const unknownParts = [0x08, 42];
for (let n = 100; n < 300; n++)
  unknownParts.push(...encodeVarintForTest((n << 3) | 2), 3, 1, 2, 3);
unknownParts.push(0x12, 2, 0x68, 0x69);
const unknownHeavy = packBatch(
  Array.from({ length: 128 }, () => Uint8Array.from(unknownParts)),
);
const whatsappBatch = packBatch(
  Array.from({ length: 128 }, () => whatsappBytes),
);
const largeSelection = Large.select(({ name, notes }) => ({ name, notes }));
const largeBytes = Large.encode(values.large);

let sink: unknown;
describe("scan", () => {
  test.skipIf(memoryMode)("fields (whatsapp message)", async ({ bench }) => {
    await bench("fields (whatsapp message)", () => {
      repeat(() => {
        sink = fields(whatsappBytes);
      });
    }).run(options);
  });

  test.skipIf(memoryMode)("scan timestamp field (whatsapp message)", async ({ bench }) => {
    await bench("scan timestamp field (whatsapp message)", () => {
      repeat(() => {
        sink = scan(whatsappBytes, [3]);
      });
    }).run(options);
  });

  test.skipIf(memoryMode)("scanBatchPortable (unknown-heavy batch)", async ({ bench }) => {
    await bench("scanBatchPortable (unknown-heavy batch)", () => {
      repeat(() => {
        sink = scanBatchPortable(unknownHeavy, [1, 2]);
      });
    }).run(options);
  });

  test.skipIf(memoryMode)("scanBatchPortable (whatsapp batch)", async ({ bench }) => {
    await bench("scanBatchPortable (whatsapp batch)", () => {
      repeat(() => {
        sink = scanBatchPortable(whatsappBatch, [3]);
      });
    }).run(options);
  });

  test.skipIf(memoryMode)("Large.select (name and notes)", async ({ bench }) => {
    await bench("Large.select (name and notes)", () => {
      repeat(() => {
        sink = largeSelection.decode(largeBytes);
      });
    }).run(options);
  });
});
void sink;
