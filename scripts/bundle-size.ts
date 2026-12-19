import { spawnSync } from "node:child_process";
import {
  readFileSync,
  renameSync,
  rmSync,
  mkdirSync,
  writeFileSync,
} from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";
import { dirname, resolve } from "node:path";
import { brotliCompressSync, constants, gzipSync } from "node:zlib";
import { build } from "esbuild";

type Measurement = { name: string; raw: number; gzip: number; brotli: number };
type GeneratedMeasurement = Measurement & {
  fixture: "tiny" | "medium";
  optimize: "code_size" | "speed";
};
type Delta = {
  name: string;
  from: string;
  to: string;
  raw: number;
  gzip: number;
  brotli: number;
};
type Report = {
  schema: "oxproto.bundle-size/v2";
  generatedAt: string;
  command: string;
  schemaFiles: string[];
  bundler: {
    name: "esbuild";
    version: string;
    options: Record<string, string | boolean>;
  };
  compression: { gzip: { level: number }; brotli: { quality: number } };
  measurements: Measurement[];
  generatedCode: GeneratedMeasurement[];
  deltas: Delta[];
};

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const cache = resolve(root, ".cache/bundle-size");
const generated = resolve(cache, "generated");
const consumers = resolve(cache, "consumers");
const bundles = resolve(cache, "bundles");
const reportPath = resolve(root, "benches/bundle-size-report.json");
const check = process.argv.includes("--check");

function run(command: string, args: string[]) {
  const result = spawnSync(command, args, { cwd: root, encoding: "utf8" });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    process.stderr.write(result.stdout);
    process.stderr.write(result.stderr);
    throw new Error(
      `${command} ${args.join(" ")} failed with exit code ${result.status}`,
    );
  }
}

function consumer(name: string, source: string) {
  const entry = resolve(consumers, `${name}.ts`);
  writeFileSync(entry, source);
  return entry;
}

function generate() {
  rmSync(cache, { recursive: true, force: true });
  for (const name of [
    "oxproto-code-size",
    "oxproto-speed",
    "protobufjs",
    "buf",
    "ts-proto",
    "protobuf-ts",
    "google",
  ])
    mkdirSync(resolve(generated, name), { recursive: true });
  mkdirSync(consumers, { recursive: true });
  mkdirSync(bundles, { recursive: true });
  run("cargo", ["build", "-p", "protoc-gen-oxproto"]);
  for (const [name, option] of [
    ["oxproto-code-size", "code_size"],
    ["oxproto-speed", "speed"],
  ] as const) {
    run("protoc", [
      "-I",
      "benches/fixtures",
      "--plugin=protoc-gen-oxproto=target/debug/protoc-gen-oxproto",
      `--oxproto_out=optimize=${option}:${resolve(generated, name)}`,
      "tiny.proto",
      "bench.proto",
      "whatsapp.proto",
    ]);
  }
  run("node_modules/.bin/pbjs", [
    "--target",
    "static-module",
    "--wrap",
    "esm",
    "--force-number",
    "--no-create",
    "--no-verify",
    "--no-convert",
    "--no-delimited",
    "--no-typeurl",
    "--no-beautify",
    "--no-comments",
    "--no-service",
    "--out",
    resolve(generated, "protobufjs/tiny.js"),
    "benches/fixtures/tiny.proto",
  ]);
  run("node_modules/.bin/pbjs", [
    "--target",
    "static-module",
    "--wrap",
    "esm",
    "--force-number",
    "--no-create",
    "--no-verify",
    "--no-convert",
    "--no-delimited",
    "--no-typeurl",
    "--no-beautify",
    "--no-comments",
    "--no-service",
    "--out",
    resolve(generated, "protobufjs/whatsapp.js"),
    "benches/fixtures/whatsapp.proto",
  ]);
  run("protoc", [
    "-I",
    "benches/fixtures",
    "--plugin=protoc-gen-es=node_modules/.bin/protoc-gen-es",
    `--es_out=${resolve(generated, "buf")}`,
    "--es_opt=target=ts,import_extension=.js",
    "tiny.proto",
    "whatsapp.proto",
  ]);
  run("protoc", [
    "-I",
    "benches/fixtures",
    "--plugin=protoc-gen-ts_proto=node_modules/.bin/protoc-gen-ts_proto",
    `--ts_proto_out=${resolve(generated, "ts-proto")}`,
    "--ts_proto_opt=esModuleInterop=true,forceLong=bigint,outputServices=none",
    "tiny.proto",
    "whatsapp.proto",
  ]);
  run("protoc", [
    "-I",
    "benches/fixtures",
    "--plugin=protoc-gen-ts=node_modules/.bin/protoc-gen-ts",
    `--ts_out=${resolve(generated, "protobuf-ts")}`,
    "--ts_opt=long_type_bigint,optimize_code_size",
    "tiny.proto",
    "whatsapp.proto",
  ]);
  run("protoc", [
    "-I",
    "benches/fixtures",
    "--plugin=protoc-gen-js=node_modules/.bin/protoc-gen-js",
    `--js_out=import_style=commonjs,binary:${resolve(generated, "google")}`,
    "tiny.proto",
    "whatsapp.proto",
  ]);
  renameSync(
    resolve(generated, "google/tiny_pb.js"),
    resolve(generated, "google/tiny_pb.cjs"),
  );
  renameSync(
    resolve(generated, "google/whatsapp_pb.js"),
    resolve(generated, "google/whatsapp_pb.cjs"),
  );
}

function entries() {
  return [
    [
      "oxproto-speed-tiny",
      consumer(
        "oxproto-speed-tiny",
        `import { decodeTiny, encodeTiny } from "../generated/oxproto-speed/tiny.ts";
const decoded = decodeTiny(encodeTiny({ id: 42n, text: "benchmark" }));
if (decoded.id !== 42n || decoded.text !== "benchmark") throw new Error("tiny round trip failed");
export const result = "42:benchmark";
`,
      ),
    ],
    [
      "oxproto-code-size-tiny",
      consumer(
        "oxproto-code-size-tiny",
        `import { Tiny } from "../generated/oxproto-code-size/tiny.ts";
const decoded = Tiny.decode(Tiny.encode({ id: 42n, text: "benchmark" }));
if (decoded.id !== 42n || decoded.text !== "benchmark") throw new Error("tiny round trip failed");
export const result = "42:benchmark";
`,
      ),
    ],
    [
      "oxproto-speed-medium",
      consumer(
        "oxproto-speed-medium",
        `import { Medium } from "../generated/oxproto-speed/bench.ts";
const decoded = Medium.decode(Medium.encode({ name: "benchmark", items: [{ id: 42n, label: "item", tags: ["tag"] }], scores: [1, 2], meta: { active: true, updatedAt: 3n, source: "source" } }));
if (decoded.name !== "benchmark" || decoded.items?.[0]?.id !== 42n || decoded.scores?.length !== 2 || decoded.meta?.updatedAt !== 3n) throw new Error("medium round trip failed");
export const result = "medium";
`,
      ),
    ],
    [
      "oxproto-code-size-medium",
      consumer(
        "oxproto-code-size-medium",
        `import { Medium } from "../generated/oxproto-code-size/bench.ts";
const decoded = Medium.decode(Medium.encode({ name: "benchmark", items: [{ id: 42n, label: "item", tags: ["tag"] }], scores: [1, 2], meta: { active: true, updatedAt: 3n, source: "source" } }));
if (decoded.name !== "benchmark" || decoded.items?.[0]?.id !== 42n || decoded.scores?.length !== 2 || decoded.meta?.updatedAt !== 3n) throw new Error("medium round trip failed");
export const result = "medium";
`,
      ),
    ],
    [
      "protobufjs",
      consumer(
        "protobufjs",
        `import { Tiny } from "../generated/protobufjs/tiny.js";
const decoded = Tiny.decode(Tiny.encode({ id: 42, text: "benchmark" }).finish());
if (Number(decoded.id) !== 42 || decoded.text !== "benchmark") throw new Error("tiny round trip failed");
export const result = "42:benchmark";
`,
      ),
    ],
    [
      "buf-protobuf-es",
      consumer(
        "buf",
        `import { create, fromBinary, toBinary } from "@bufbuild/protobuf";
import { TinySchema } from "../generated/buf/tiny_pb.ts";
const decoded = fromBinary(TinySchema, toBinary(TinySchema, create(TinySchema, { id: 42n, text: "benchmark" })));
if (decoded.id !== 42n || decoded.text !== "benchmark") throw new Error("tiny round trip failed");
export const result = "42:benchmark";
`,
      ),
    ],
    [
      "ts-proto",
      consumer(
        "ts-proto",
        `import { Tiny } from "../generated/ts-proto/tiny.ts";
const decoded = Tiny.decode(Tiny.encode({ id: 42n, text: "benchmark" }).finish());
if (decoded.id !== 42n || decoded.text !== "benchmark") throw new Error("tiny round trip failed");
export const result = "42:benchmark";
`,
      ),
    ],
    [
      "protobuf-ts",
      consumer(
        "protobuf-ts",
        `import { Tiny } from "../generated/protobuf-ts/tiny.ts";
const decoded = Tiny.fromBinary(Tiny.toBinary({ id: 42n, text: "benchmark" }));
if (decoded.id !== 42n || decoded.text !== "benchmark") throw new Error("tiny round trip failed");
export const result = "42:benchmark";
`,
      ),
    ],
    [
      "google-protobuf",
      consumer(
        "google",
        `import { Tiny } from "../generated/google/tiny_pb.cjs";
const value = new Tiny();
value.setId(42);
value.setText("benchmark");
const decoded = Tiny.deserializeBinary(value.serializeBinary());
if (Number(decoded.getId()) !== 42 || decoded.getText() !== "benchmark") throw new Error("tiny round trip failed");
export const result = "42:benchmark";
`,
      ),
    ],
    [
      "oxproto-speed-whatsapp",
      consumer(
        "oxproto-speed-whatsapp",
        `import { WebMessageInfo } from "../generated/oxproto-speed/whatsapp.ts";
const value = { key: { remoteJid: "120363401234567890@g.us", fromMe: true, id: "3EB0A7F1C2D34E5F6789", participant: "15551234567@s.whatsapp.net" }, message: { conversation: "benchmark conversation", extendedTextMessage: { text: "A WhatsApp-shaped bundle benchmark message.", matchedText: "https://example.test/oxproto", jpegThumbnail: Uint8Array.of(1, 2, 3, 4), contextInfo: { stanzaId: "3EB0A7F1C2D34E5F6788", participant: "15557654321@s.whatsapp.net", remoteJid: "120363401234567890@g.us" }, doNotPlayInline: true, thumbnailHeight: 720, thumbnailWidth: 1280 } }, messageTimestamp: 1725000000n, status: 3, participant: "15557654321@s.whatsapp.net", messageC2STimestamp: 1725000001n };
const decoded = WebMessageInfo.decode(WebMessageInfo.encode(value));
if (decoded.key?.id !== value.key.id || decoded.message?.extendedTextMessage?.contextInfo?.remoteJid !== value.message.extendedTextMessage.contextInfo.remoteJid || decoded.messageTimestamp !== value.messageTimestamp) throw new Error("WhatsApp round trip failed");
export const result = "whatsapp";
`,
      ),
    ],
    [
      "oxproto-code-size-whatsapp",
      consumer(
        "oxproto-code-size-whatsapp",
        `import { WebMessageInfo } from "../generated/oxproto-code-size/whatsapp.ts";
const value = { key: { remoteJid: "120363401234567890@g.us", fromMe: true, id: "3EB0A7F1C2D34E5F6789", participant: "15551234567@s.whatsapp.net" }, message: { conversation: "benchmark conversation", extendedTextMessage: { text: "A WhatsApp-shaped bundle benchmark message.", matchedText: "https://example.test/oxproto", jpegThumbnail: Uint8Array.of(1, 2, 3, 4), contextInfo: { stanzaId: "3EB0A7F1C2D34E5F6788", participant: "15557654321@s.whatsapp.net", remoteJid: "120363401234567890@g.us" }, doNotPlayInline: true, thumbnailHeight: 720, thumbnailWidth: 1280 } }, messageTimestamp: 1725000000n, status: 3, participant: "15557654321@s.whatsapp.net", messageC2STimestamp: 1725000001n };
const decoded = WebMessageInfo.decode(WebMessageInfo.encode(value));
if (decoded.key?.id !== value.key.id || decoded.message?.extendedTextMessage?.contextInfo?.remoteJid !== value.message.extendedTextMessage.contextInfo.remoteJid || decoded.messageTimestamp !== value.messageTimestamp) throw new Error("WhatsApp round trip failed");
export const result = "whatsapp";
`,
      ),
    ],
    [
      "protobufjs-whatsapp",
      consumer(
        "protobufjs-whatsapp",
        `import { WebMessageInfo } from "../generated/protobufjs/whatsapp.js";
const value = { key: { remoteJid: "120363401234567890@g.us", fromMe: true, id: "3EB0A7F1C2D34E5F6789", participant: "15551234567@s.whatsapp.net" }, message: { conversation: "benchmark conversation", extendedTextMessage: { text: "A WhatsApp-shaped bundle benchmark message.", matchedText: "https://example.test/oxproto", jpegThumbnail: Uint8Array.of(1, 2, 3, 4), contextInfo: { stanzaId: "3EB0A7F1C2D34E5F6788", participant: "15557654321@s.whatsapp.net", remoteJid: "120363401234567890@g.us" }, doNotPlayInline: true, thumbnailHeight: 720, thumbnailWidth: 1280 } }, messageTimestamp: 1725000000, status: 3, participant: "15557654321@s.whatsapp.net", messageC2STimestamp: 1725000001 };
const decoded = WebMessageInfo.decode(WebMessageInfo.encode(value).finish());
if (decoded.key?.id !== value.key.id || decoded.message?.extendedTextMessage?.contextInfo?.remoteJid !== value.message.extendedTextMessage.contextInfo.remoteJid || Number(decoded.messageTimestamp) !== value.messageTimestamp) throw new Error("WhatsApp round trip failed");
export const result = "whatsapp";
`,
      ),
    ],
    [
      "buf-protobuf-es-whatsapp",
      consumer(
        "buf-whatsapp",
        `import { create, fromBinary, toBinary } from "@bufbuild/protobuf";
import { WebMessageInfoSchema } from "../generated/buf/whatsapp_pb.ts";
const value = { key: { remoteJid: "120363401234567890@g.us", fromMe: true, id: "3EB0A7F1C2D34E5F6789", participant: "15551234567@s.whatsapp.net" }, message: { conversation: "benchmark conversation", extendedTextMessage: { text: "A WhatsApp-shaped bundle benchmark message.", matchedText: "https://example.test/oxproto", jpegThumbnail: Uint8Array.of(1, 2, 3, 4), contextInfo: { stanzaId: "3EB0A7F1C2D34E5F6788", participant: "15557654321@s.whatsapp.net", remoteJid: "120363401234567890@g.us" }, doNotPlayInline: true, thumbnailHeight: 720, thumbnailWidth: 1280 } }, messageTimestamp: 1725000000n, status: 3, participant: "15557654321@s.whatsapp.net", messageC2STimestamp: 1725000001n };
const decoded = fromBinary(WebMessageInfoSchema, toBinary(WebMessageInfoSchema, create(WebMessageInfoSchema, value)));
if (decoded.key?.id !== value.key.id || decoded.message?.extendedTextMessage?.contextInfo?.remoteJid !== value.message.extendedTextMessage.contextInfo.remoteJid || decoded.messageTimestamp !== value.messageTimestamp) throw new Error("WhatsApp round trip failed");
export const result = "whatsapp";
`,
      ),
    ],
    [
      "ts-proto-whatsapp",
      consumer(
        "ts-proto-whatsapp",
        `import { WebMessageInfo } from "../generated/ts-proto/whatsapp.ts";
const value = { key: { remoteJid: "120363401234567890@g.us", fromMe: true, id: "3EB0A7F1C2D34E5F6789", participant: "15551234567@s.whatsapp.net" }, message: { conversation: "benchmark conversation", extendedTextMessage: { text: "A WhatsApp-shaped bundle benchmark message.", matchedText: "https://example.test/oxproto", jpegThumbnail: Uint8Array.of(1, 2, 3, 4), contextInfo: { stanzaId: "3EB0A7F1C2D34E5F6788", participant: "15557654321@s.whatsapp.net", remoteJid: "120363401234567890@g.us" }, doNotPlayInline: true, thumbnailHeight: 720, thumbnailWidth: 1280 } }, messageTimestamp: 1725000000n, status: 3, participant: "15557654321@s.whatsapp.net", messageC2STimestamp: 1725000001n };
const decoded = WebMessageInfo.decode(WebMessageInfo.encode(value).finish());
if (decoded.key?.id !== value.key.id || decoded.message?.extendedTextMessage?.contextInfo?.remoteJid !== value.message.extendedTextMessage.contextInfo.remoteJid || decoded.messageTimestamp !== value.messageTimestamp) throw new Error("WhatsApp round trip failed");
export const result = "whatsapp";
`,
      ),
    ],
    [
      "protobuf-ts-whatsapp",
      consumer(
        "protobuf-ts-whatsapp",
        `import { WebMessageInfo } from "../generated/protobuf-ts/whatsapp.ts";
const value = { key: { remoteJid: "120363401234567890@g.us", fromMe: true, id: "3EB0A7F1C2D34E5F6789", participant: "15551234567@s.whatsapp.net" }, message: { conversation: "benchmark conversation", extendedTextMessage: { text: "A WhatsApp-shaped bundle benchmark message.", matchedText: "https://example.test/oxproto", jpegThumbnail: Uint8Array.of(1, 2, 3, 4), contextInfo: { stanzaId: "3EB0A7F1C2D34E5F6788", participant: "15557654321@s.whatsapp.net", remoteJid: "120363401234567890@g.us" }, doNotPlayInline: true, thumbnailHeight: 720, thumbnailWidth: 1280 } }, messageTimestamp: 1725000000n, status: 3, participant: "15557654321@s.whatsapp.net", messageC2STimestamp: 1725000001n };
const decoded = WebMessageInfo.fromBinary(WebMessageInfo.toBinary(value));
if (decoded.key?.id !== value.key.id || decoded.message?.extendedTextMessage?.contextInfo?.remoteJid !== value.message.extendedTextMessage.contextInfo.remoteJid || decoded.messageTimestamp !== value.messageTimestamp) throw new Error("WhatsApp round trip failed");
export const result = "whatsapp";
`,
      ),
    ],
    [
      "google-protobuf-whatsapp",
      consumer(
        "google-whatsapp",
        `import { ContextInfo, ExtendedTextMessage, Message, MessageKey, WebMessageInfo } from "../generated/google/whatsapp_pb.cjs";
const key = new MessageKey(); key.setRemotejid("120363401234567890@g.us"); key.setFromme(true); key.setId("3EB0A7F1C2D34E5F6789"); key.setParticipant("15551234567@s.whatsapp.net");
const contextInfo = new ContextInfo(); contextInfo.setStanzaid("3EB0A7F1C2D34E5F6788"); contextInfo.setParticipant("15557654321@s.whatsapp.net"); contextInfo.setRemotejid("120363401234567890@g.us");
const extendedTextMessage = new ExtendedTextMessage(); extendedTextMessage.setText("A WhatsApp-shaped bundle benchmark message."); extendedTextMessage.setMatchedtext("https://example.test/oxproto"); extendedTextMessage.setJpegthumbnail(Uint8Array.of(1, 2, 3, 4)); extendedTextMessage.setContextinfo(contextInfo); extendedTextMessage.setDonotplayinline(true); extendedTextMessage.setThumbnailheight(720); extendedTextMessage.setThumbnailwidth(1280);
const message = new Message(); message.setConversation("benchmark conversation"); message.setExtendedtextmessage(extendedTextMessage);
const value = new WebMessageInfo(); value.setKey(key); value.setMessage(message); value.setMessagetimestamp("1725000000"); value.setStatus(3); value.setParticipant("15557654321@s.whatsapp.net"); value.setMessagec2stimestamp("1725000001");
const decoded = WebMessageInfo.deserializeBinary(value.serializeBinary());
if (decoded.getKey()?.getId() !== key.getId() || decoded.getMessage()?.getExtendedtextmessage()?.getContextinfo()?.getRemotejid() !== contextInfo.getRemotejid() || String(decoded.getMessagetimestamp()) !== "1725000000") throw new Error("WhatsApp round trip failed");
export const result = "whatsapp";
`,
      ),
    ],
  ] as const;
}

async function measure(
  name: string,
  entryPoint: string,
  expectedResult: string,
): Promise<Measurement> {
  const outfile = resolve(bundles, `${name}.mjs`);
  await build({
    entryPoints: [entryPoint],
    outfile,
    bundle: true,
    format: "esm",
    platform: "browser",
    target: "es2022",
    minify: true,
    treeShaking: true,
    legalComments: "none",
    alias: { "@oxidezap/oxproto": resolve(root, "packages/proto/src/index.ts") },
  });
  const module = await import(
    `${pathToFileURL(outfile).href}?run=${Date.now()}`
  );
  if (module.result !== expectedResult)
    throw new Error(`${name} bundle did not produce its expected result`);
  return measureBytes(name, readFileSync(outfile));
}

function measureBytes(name: string, bytes: Uint8Array): Measurement {
  return {
    name,
    raw: bytes.length,
    gzip: gzipSync(bytes, { level: 9 }).length,
    brotli: brotliCompressSync(bytes, {
      params: { [constants.BROTLI_PARAM_QUALITY]: 11 },
    }).length,
  };
}

function delta(name: string, from: Measurement, to: Measurement): Delta {
  return {
    name,
    from: from.name,
    to: to.name,
    raw: to.raw - from.raw,
    gzip: to.gzip - from.gzip,
    brotli: to.brotli - from.brotli,
  };
}

async function main() {
  generate();
  const measurements: Measurement[] = [];
  for (const [name, entryPoint] of entries())
    measurements.push(
      await measure(
        name,
        entryPoint,
        name.endsWith("-medium")
          ? "medium"
          : name.endsWith("-whatsapp")
            ? "whatsapp"
            : "42:benchmark",
      ),
    );
  const generatedCode: GeneratedMeasurement[] = [];
  for (const [optimize, directory] of [
    ["code_size", "oxproto-code-size"],
    ["speed", "oxproto-speed"],
  ] as const) {
    for (const [fixture, file] of [
      ["tiny", "tiny.ts"],
      ["medium", "bench.ts"],
    ] as const) {
      generatedCode.push({
        ...measureBytes(
          `oxproto-${optimize}-${fixture}`,
          readFileSync(resolve(generated, directory, file)),
        ),
        fixture,
        optimize,
      });
    }
  }
  const generatedMeasurement = (optimize: GeneratedMeasurement["optimize"], fixture: GeneratedMeasurement["fixture"]) => {
    const measurement = generatedCode.find(
      (entry) => entry.optimize === optimize && entry.fixture === fixture,
    );
    if (!measurement) throw new Error(`missing generated ${optimize} ${fixture} measurement`);
    return measurement;
  };
  const deltas = [
    delta("oxproto-code-size-medium-minus-tiny", generatedMeasurement("code_size", "tiny"), generatedMeasurement("code_size", "medium")),
    delta("oxproto-speed-medium-minus-tiny", generatedMeasurement("speed", "tiny"), generatedMeasurement("speed", "medium")),
    delta("oxproto-code-size-minus-speed-tiny", generatedMeasurement("speed", "tiny"), generatedMeasurement("code_size", "tiny")),
    delta("oxproto-code-size-minus-speed-medium", generatedMeasurement("speed", "medium"), generatedMeasurement("code_size", "medium")),
  ];
  const esbuild = JSON.parse(
    readFileSync(resolve(root, "node_modules/esbuild/package.json"), "utf8"),
  ) as { version: string };
  const report: Report = {
    schema: "oxproto.bundle-size/v2",
    generatedAt: new Date().toISOString(),
    command: "npm run bundle-size",
    schemaFiles: [
      "benches/fixtures/tiny.proto",
      "benches/fixtures/bench.proto",
      "benches/fixtures/whatsapp.proto",
    ],
    bundler: {
      name: "esbuild",
      version: esbuild.version,
      options: {
        bundle: true,
        format: "esm",
        platform: "browser",
        target: "es2022",
        minify: true,
        treeShaking: true,
        legalComments: "none",
      },
    },
    compression: { gzip: { level: 9 }, brotli: { quality: 11 } },
    measurements,
    generatedCode,
    deltas,
  };
  if (check) {
    const previous = JSON.parse(readFileSync(reportPath, "utf8")) as Report;
    const { generatedAt: _previousGeneratedAt, ...previousStable } = previous;
    const { generatedAt: _reportGeneratedAt, ...reportStable } = report;
    if (JSON.stringify(previousStable) !== JSON.stringify(reportStable))
      throw new Error("bundle-size report is stale; run npm run bundle-size");
    return;
  }
  writeFileSync(reportPath, `${JSON.stringify(report, null, 2)}\n`);
  process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
}

await main();
