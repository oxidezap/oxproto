import { statSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const wasmPath = resolve(root, "packages/proto/wasm/oxproto.wasm");
const limit = Number(process.env.OXPROTO_WASM_MAX_BYTES ?? 16 * 1024);

const { size } = statSync(wasmPath);
process.stdout.write(`oxproto.wasm: ${size} bytes (limit ${limit})\n`);
if (!Number.isSafeInteger(limit) || limit <= 0) {
  throw new Error(`invalid OXPROTO_WASM_MAX_BYTES: ${process.env.OXPROTO_WASM_MAX_BYTES}`);
}
if (size > limit) {
  throw new Error(`oxproto.wasm is ${size} bytes, over the ${limit} byte limit`);
}
