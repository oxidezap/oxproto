import { spawnSync } from "node:child_process";
import { mkdirSync, renameSync, rmSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const outDir = resolve(root, ".cache/bench-generated");
const fixtures = [
  "benches/fixtures/tiny.proto",
  "benches/fixtures/bench.proto",
  "benches/fixtures/scenarios.proto",
  "benches/fixtures/map.proto",
  "benches/fixtures/oneof.proto",
  "benches/fixtures/whatsapp.proto",
];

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

rmSync(outDir, { recursive: true, force: true });
for (const backend of [
  "protobufjs",
  "buf",
  "ts-proto",
  "protobuf-ts",
  "google-protobuf",
])
  mkdirSync(resolve(outDir, backend), { recursive: true });

run("node_modules/.bin/pbjs", [
  "--target",
  "static-module",
  "--wrap",
  "commonjs",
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
  resolve(outDir, "protobufjs/bench.cjs"),
  ...fixtures,
]);
run("protoc", [
  "-I",
  "benches/fixtures",
  "--plugin=protoc-gen-es=node_modules/.bin/protoc-gen-es",
  `--es_out=${resolve(outDir, "buf")}`,
  "--es_opt=target=ts,import_extension=.js",
  ...fixtures.map((file) => file.replace("benches/fixtures/", "")),
]);
run("protoc", [
  "-I",
  "benches/fixtures",
  "--plugin=protoc-gen-ts_proto=node_modules/.bin/protoc-gen-ts_proto",
  `--ts_proto_out=${resolve(outDir, "ts-proto")}`,
  "--ts_proto_opt=esModuleInterop=true,forceLong=bigint,outputServices=none",
  ...fixtures.map((file) => file.replace("benches/fixtures/", "")),
]);
run("protoc", [
  "-I",
  "benches/fixtures",
  "--plugin=protoc-gen-ts=node_modules/.bin/protoc-gen-ts",
  `--ts_out=${resolve(outDir, "protobuf-ts")}`,
  "--ts_opt=long_type_bigint,optimize_code_size",
  ...fixtures.map((file) => file.replace("benches/fixtures/", "")),
]);
run("protoc", [
  "-I",
  "benches/fixtures",
  "--plugin=protoc-gen-js=node_modules/.bin/protoc-gen-js",
  `--js_out=import_style=commonjs,binary:${resolve(outDir, "google-protobuf")}`,
  ...fixtures.map((file) => file.replace("benches/fixtures/", "")),
]);
for (const name of ["tiny", "bench", "scenarios", "map", "oneof", "whatsapp"])
  renameSync(
    resolve(outDir, `google-protobuf/${name}_pb.js`),
    resolve(outDir, `google-protobuf/${name}_pb.cjs`),
  );
