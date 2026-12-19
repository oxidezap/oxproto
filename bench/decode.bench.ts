import { describe, test } from "vitest";
import { memoryMode, options, repeat } from "./options.ts";
import { Medium } from "../packages/benchmark-fixtures/generated/bench.ts";
import {
  Large,
  LargePacked,
  Utf8Text,
  Wide,
} from "../packages/benchmark-fixtures/generated/scenarios.ts";
import { Catalog } from "../packages/benchmark-fixtures/generated/map.ts";
import { Event } from "../packages/benchmark-fixtures/generated/oneof.ts";
import { WebMessageInfo } from "../packages/benchmark-fixtures/generated/whatsapp.ts";
import { createSchema } from "../packages/proto/src/index.ts";
import { values } from "../benches/backends/common.ts";

const mediumBytes = Medium.encode(values.medium);
const largeBytes = Large.encode(values.large);
const wideBytes = Wide.encode(values.wide);
const utf8Bytes = Utf8Text.encode(values.utf8);
const largePackedBytes = LargePacked.encode(values.largePacked);
const catalogBytes = Catalog.encode(values.maps);
const eventBytes = Event.encode(values.oneof);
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
const genericMedium = createSchema([
  { number: 1, name: "name", kind: "string" } as const,
  {
    number: 2,
    name: "items",
    kind: "message",
    message: createSchema([
      { number: 1, name: "id", kind: "uint64" } as const,
      { number: 2, name: "label", kind: "string" } as const,
      { number: 3, name: "tags", kind: "string", repeated: true } as const,
    ]),
    repeated: true,
  } as const,
  { number: 3, name: "scores", kind: "uint32", repeated: true, packed: true } as const,
  {
    number: 4,
    name: "meta",
    kind: "message",
    message: createSchema([
      { number: 1, name: "active", kind: "bool" } as const,
      { number: 2, name: "updatedAt", kind: "uint64" } as const,
      { number: 3, name: "source", kind: "string" } as const,
    ]),
  } as const,
]);

let sink: unknown;
describe("decode", () => {
  test.skipIf(memoryMode)("Medium.decode", async ({ bench }) => {
    await bench("Medium.decode", () => {
      repeat(() => {
        sink = Medium.decode(mediumBytes);
      });
    }).run(options);
  });

  test.skipIf(memoryMode)("Large.decode", async ({ bench }) => {
    await bench("Large.decode", () => {
      repeat(() => {
        sink = Large.decode(largeBytes);
      });
    }).run(options);
  });

  test.skipIf(memoryMode)("Wide.decode", async ({ bench }) => {
    await bench("Wide.decode", () => {
      repeat(() => {
        sink = Wide.decode(wideBytes);
      });
    }).run(options);
  });

  test.skipIf(memoryMode)("Utf8Text.decode", async ({ bench }) => {
    await bench("Utf8Text.decode", () => {
      repeat(() => {
        sink = Utf8Text.decode(utf8Bytes);
      });
    }).run(options);
  });

  test.skipIf(memoryMode)("LargePacked.decode", async ({ bench }) => {
    await bench("LargePacked.decode", () => {
      repeat(() => {
        sink = LargePacked.decode(largePackedBytes);
      });
    }).run(options);
  });

  test.skipIf(memoryMode)("Catalog.decode (map)", async ({ bench }) => {
    await bench("Catalog.decode (map)", () => {
      repeat(() => {
        sink = Catalog.decode(catalogBytes);
      });
    }).run(options);
  });

  test.skipIf(memoryMode)("Event.decode (oneof)", async ({ bench }) => {
    await bench("Event.decode (oneof)", () => {
      repeat(() => {
        sink = Event.decode(eventBytes);
      });
    }).run(options);
  });

  test.skipIf(memoryMode)("WebMessageInfo.decode", async ({ bench }) => {
    await bench("WebMessageInfo.decode", () => {
      repeat(() => {
        sink = WebMessageInfo.decode(whatsappBytes);
      });
    }).run(options);
  });

  test.skipIf(memoryMode)("generic Medium.decode", async ({ bench }) => {
    await bench("generic Medium.decode", () => {
      repeat(() => {
        sink = genericMedium.decode(mediumBytes);
      });
    }).run(options);
  });
});
void sink;
