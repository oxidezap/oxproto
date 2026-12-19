import { spawnSync } from "node:child_process";
import { mkdirSync, rmSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const tsOut = resolve(root, ".cache/waproto-ts");
const jsOut = resolve(root, ".cache/waproto-js");

function run(command: string, args: string[]) {
  const result = spawnSync(command, args, { cwd: root, stdio: "inherit" });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new Error(
      `${command} ${args.join(" ")} failed with exit code ${result.status}`,
    );
  }
}

rmSync(tsOut, { recursive: true, force: true });
rmSync(jsOut, { recursive: true, force: true });
mkdirSync(tsOut, { recursive: true });
mkdirSync(jsOut, { recursive: true });

run("cargo", ["build", "-p", "protoc-gen-oxproto"]);
run("protoc", [
  "-I",
  "tests/fixtures/waproto",
  "--plugin=protoc-gen-oxproto=target/debug/protoc-gen-oxproto",
  `--oxproto_out=${tsOut}`,
  "whatsapp.proto",
]);
run("./node_modules/.bin/tsc", [
  resolve(tsOut, "whatsapp.ts"),
  "--outDir",
  jsOut,
  "--module",
  "NodeNext",
  "--moduleResolution",
  "NodeNext",
  "--target",
  "ES2022",
  "--strict",
  "--skipLibCheck",
  "--rewriteRelativeImportExtensions",
  "true",
  "--declaration",
  "false",
]);
