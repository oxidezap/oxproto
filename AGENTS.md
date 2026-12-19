# Project agent memory

This file is the project's committed home for project-intrinsic agent knowledge: build, test, release, architecture, and sharp-edge notes that should travel with the code.

## Codegen and perf loop

- Touching `crates/oxproto-codegen` requires regenerating committed fixtures with `npm run generate:oxproto` and `npm run generate:test-fixtures`. `npm test` runs both via pretest.
- Perf claims need `BENCH_PAIRS=20 node benches/stats.ts` and `node benches/medium-pairs.ts` for quick A/B reads.
- Memory claims need `MEMORY_MODE=both node benches/memory.ts`. Dist rows are the gate. Ts-source rows record the dev surface.
- Size claims need `npm run size` and `npm run bundle-size` against `benches/bundle-size-report.json`. `--check` enforces freshness.
- The speed fast codec emits a single-pass pooled writer instead of size-then-write. Cross-file message references fail loudly in the generator.
- Pure-speed files build schema objects with `specializedSchema` (see `packages/proto/src/index.ts`). Files keeping any generic schema keep the spread form because it bundles smaller there. Speed shells carry `/*@__PURE__*/` so bundlers drop unimported schemas.

## Benchmark scenario classes

- New-class fixtures are `benches/fixtures/scenarios.proto`, `map.proto`, and `oneof.proto`. Values, canonical bytes, and reps live in `benches/backends/common.ts`. Every adapter in `benches/backends/*.ts` implements every fixture.
- Regenerate after touching fixtures or the generator with `npm run generate:oxproto` plus `npm run generate:bench`. Gate files must regenerate byte-identically or the gate evidence needs a refresh.
- Fast-codec sharp edges are tags as static stores, no shadowing of a field named `values`, ordered map fast paths with a general-loop fallback, generic map entry messages, Buffer string decode with a U+FFFD-guarded fatal recheck (see `packages/proto/src/utf8.ts`), one shared truncation binding per file, `_rU64` reuse for multi-byte bool reads, and slab allocation for outputs above ~80B with backpatched length slots.

## Proto2 support

- The generator detects syntax per file and keeps proto3 output byte-identical. Proto2 adds required validation, explicit defaults, closed enums, unpacked-by-default packed flags, canonical field-number wire order, lazy getters for forward schema references, and generic fallback for defaulted or helper-less messages. See `crates/oxproto-codegen/src/main.rs` and `FieldSpec.required/default/closed/enumValues` in `packages/proto/src/index.ts`.
- `tests/fixtures/waproto/whatsapp.proto` is the read-only waproto copy. `npm run generate:waproto` regenerates plus compiles it to `.cache/`. `node --test tests/waproto-differential.test.ts` compares all 752 messages and 217 enums against protobufjs. `npm run fuzz:proto2` runs the seeded differential fuzz (`FUZZ_ITERS`, `FUZZ_MS`, `FUZZ_SEED` bound it).

## Maintaining this file

Keep this file for knowledge useful to almost every future agent session in this project.
Do not repeat what the codebase already shows; point to the authoritative file or command instead.
Prefer rewriting or pruning existing entries over appending new ones.
When updating this file, preserve this bar for all agents and keep entries concise.
