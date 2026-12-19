import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { generate } from "../packages/protoc-gen-oxproto/src/cli.ts";

const input = resolve(process.argv[2] ?? "benches/fixtures/tiny.proto");
const output = resolve(
  process.argv[3] ?? ".cache/fixture/tiny.ts",
);
const source = readFileSync(input, "utf8");
mkdirSync(dirname(output), { recursive: true });
writeFileSync(output, generate(source, input));
process.stdout.write(`${output}\n`);
