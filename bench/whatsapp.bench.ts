import { describe, test } from "vitest";
import { memoryMode, options, repeat } from "./options.ts";
import { WebMessageInfo } from "../packages/benchmark-fixtures/generated/whatsapp.ts";
import {
  packBatch,
  type FieldRef,
} from "../packages/proto/src/index.ts";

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
const wire = WebMessageInfo.encode(whatsappValue);
const batch = packBatch(Array.from({ length: 128 }, () => wire));

type WhatsAppSelectionFields = {
  key: {
    id: FieldRef<string | undefined>;
    remoteJid: FieldRef<string | undefined>;
  };
  messageTimestamp: FieldRef<bigint | undefined>;
  message: {
    extendedTextMessage: {
      text: FieldRef<string | undefined>;
      contextInfo: { remoteJid: FieldRef<string | undefined> };
    };
  };
};
const selection = WebMessageInfo.select((fields) => {
  const root = fields as unknown as WhatsAppSelectionFields;
  return {
    id: root.key.id,
    remoteJid: root.key.remoteJid,
    timestamp: root.messageTimestamp,
    text: root.message.extendedTextMessage.text,
    contextRemoteJid: root.message.extendedTextMessage.contextInfo.remoteJid,
  };
});

let sink: unknown;
describe("whatsapp selective decode", () => {
  test.skipIf(memoryMode)("WebMessageInfo.select (projection)", async ({ bench }) => {
    await bench("WebMessageInfo.select (projection)", () => {
      repeat(() => {
        sink = selection.decode(wire);
      });
    }).run(options);
  });

  test.skipIf(memoryMode)("WebMessageInfo.selectBatch (projection)", async ({ bench }) => {
    await bench("WebMessageInfo.selectBatch (projection)", () => {
      sink = selection.decodeBatch(batch);
    }).run(options);
  });
});
void sink;
