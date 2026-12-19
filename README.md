# @oxidezap/proto

`@oxidezap/proto` is a small Protocol Buffers implementation for TypeScript with a safe Rust wire core.
The object codec stays synchronous and dependency-free.
The WASM module covers operations that benefit from contiguous memory, such as field scanning and packed batches.

## Status

This repository is an early working release.
Binary encoding and decoding cover scalar wire types, nested messages, repeated fields, packed fields, maps, oneof, unknown-field skipping, size limits, and UTF-8 validation.
Proto2 descriptors, Editions, enum declarations, and official conformance are not claimed.
See `conformance/README.md` for the local suite and `fuzz/README.md` for malformed-input coverage.

## Quick start

```ts
import { createSchema } from "@oxidezap/proto";

interface User {
  readonly id?: bigint;
  readonly name?: string;
}
const User = createSchema<User>([
  { number: 1, name: "id", kind: "uint64" },
  { number: 2, name: "name", kind: "string" },
]);
const bytes = User.encode({ id: 42n, name: "Lucas" });
const value = User.decode(bytes);
```

Generate a fixture with `npx protoc-gen-oxproto benches/fixtures/tiny.proto`.
Generated files import only the runtime package.

## Design

The schema table handles full object materialization.
The Rust wire crate in `crates/oxproto-wire` validates tags, lengths, and varints without panics.
The WASM ABI in `crates/oxproto-wasm` exposes one arena and a batch scanner.
See `benches/README.md` for benchmark design and `benches/memory-report.json` for measured memory.

## Reproducible checks

```sh
cargo test --workspace
npm install
npm run typecheck
npm test
npm run conformance
npm run size
npm run test:bundle-size
```

Benchmark commands live in `package.json` under `bench`.
Each adapter runs in a child process and validates before warmup, outside the timed loop.
See `benches/README.md` for fixtures, inputs, and repetition counts.

## Runtime support

The TypeScript codec runs on Node 22.6 or newer, Bun, Deno, and modern browsers.
Node runs the repository `.ts` tools directly through native type stripping.
The WASM module uses the standard WebAssembly API and imports no WASI functions.
