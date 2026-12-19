import { describe, test } from "vitest";
import { memoryMode, options, repeat } from "./options.ts";
import {
  Medium,
  decodeTinyInt,
  decodeTinyString,
  encodeTinyInt,
  encodeTinyString,
} from "../packages/benchmark-fixtures/generated/bench.ts";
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

const whatsappValue = {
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
};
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
describe("encode", () => {
  test("encodeTinyInt", async ({ bench }) => {
    await bench("encodeTinyInt", () => {
      repeat(() => {
        sink = encodeTinyInt(values.tinyInt);
      });
    }).run(options);
  });

  test.skipIf(memoryMode)("decodeTinyInt", async ({ bench }) => {
    const bytes = encodeTinyInt(values.tinyInt);
    await bench("decodeTinyInt", () => {
      repeat(() => {
        sink = decodeTinyInt(bytes);
      });
    }).run(options);
  });

  test("encodeTinyString", async ({ bench }) => {
    await bench("encodeTinyString", () => {
      repeat(() => {
        sink = encodeTinyString(values.tinyString);
      });
    }).run(options);
  });

  test.skipIf(memoryMode)("decodeTinyString", async ({ bench }) => {
    const bytes = encodeTinyString(values.tinyString);
    await bench("decodeTinyString", () => {
      repeat(() => {
        sink = decodeTinyString(bytes);
      });
    }).run(options);
  });

  test("Medium.encode", async ({ bench }) => {
    await bench("Medium.encode", () => {
      repeat(() => {
        sink = Medium.encode(values.medium);
      });
    }).run(options);
  });

  test("Large.encode", async ({ bench }) => {
    await bench("Large.encode", () => {
      repeat(() => {
        sink = Large.encode(values.large);
      });
    }).run(options);
  });

  test("Wide.encode", async ({ bench }) => {
    await bench("Wide.encode", () => {
      repeat(() => {
        sink = Wide.encode(values.wide);
      });
    }).run(options);
  });

  test("Utf8Text.encode", async ({ bench }) => {
    await bench("Utf8Text.encode", () => {
      repeat(() => {
        sink = Utf8Text.encode(values.utf8);
      });
    }).run(options);
  });

  test("LargePacked.encode", async ({ bench }) => {
    await bench("LargePacked.encode", () => {
      repeat(() => {
        sink = LargePacked.encode(values.largePacked);
      });
    }).run(options);
  });

  test("Catalog.encode (map)", async ({ bench }) => {
    await bench("Catalog.encode (map)", () => {
      repeat(() => {
        sink = Catalog.encode(values.maps);
      });
    }).run(options);
  });

  test("Event.encode (oneof)", async ({ bench }) => {
    await bench("Event.encode (oneof)", () => {
      repeat(() => {
        sink = Event.encode(values.oneof);
      });
    }).run(options);
  });

  test("WebMessageInfo.encode", async ({ bench }) => {
    await bench("WebMessageInfo.encode", () => {
      repeat(() => {
        sink = WebMessageInfo.encode(whatsappValue);
      });
    }).run(options);
  });

  test("generic Medium.encode", async ({ bench }) => {
    await bench("generic Medium.encode", () => {
      repeat(() => {
        sink = genericMedium.encode(
          values.medium as Parameters<typeof genericMedium.encode>[0],
        );
      });
    }).run(options);
  });
});
void sink;
