# Benchmarks

`run.ts` spawns one child process per adapter, fixture, operation, and input form,
exactly as a sequential run would: every combination still runs in its own fresh
process with unchanged reps, warmups, checks, and env. The children simply run
concurrently (up to `BENCH_JOBS` at a time, default: CPU count, capped at 6
backends worth of work) and results are merged back into canonical fixture,
operation, backend, input order. `BENCH_SEQUENTIAL=1` forces the old strictly
sequential schedule for A/B comparisons. Workers start staggered
(`BENCH_STAGGER_MS`, default 500) and children are pinned to disjoint cores via
`taskset` when available (`BENCH_CPUS` selects the cores, `BENCH_NO_PIN=1`
disables pinning) so the import storm never lands inside a short measurement.

Do not batch several combinations into one backend process to save startups:
measuring many combos per process was tried and rejected because later encodes
inherit the pooled writer grown by earlier large encodes (up to 3x slower
encode numbers, flipped win/loss verdicts) and run heat-soaked. Fresh process
per combination is what keeps every number comparable.
`stats.ts` alternates backend order and reports the median ratio with a bootstrap interval.
Inputs are created before timing.
Each adapter validates before warmup, never inside a timed loop.
`memory.ts` reports child RSS and actual linear memory after WASM instantiation.
`MEMORY_MODE` values and row meanings are documented at the top of `memory.ts`.
`MEMORY_RECORD=<path>` writes the report JSON.
`benches/memory-report.json` is the checked-in gate evidence.

## WhatsApp-shaped workloads

`npm run bench:whatsapp` generates `benches/fixtures/whatsapp.proto` for OxProto and protobufjs, then writes JSON to stdout.
The local fixture reuses Baileys message shapes with compact local field numbers.
It is a separate minimal schema and is not suitable for WhatsApp traffic.
The fixture carries a 4 KiB thumbnail, nested context data, and 64-bit timestamps.
Every run compares encoder bytes and checks decoded values before warmup.
protobufjs has no selective decode or batch API, so its selective and batch rows decode fully and project the same values.
Those rows are end-to-end fallback comparisons, not like-for-like API measurements.
`BENCH_REPS`, `BENCH_SELECT_REPS`, `BENCH_BATCH_REPS`, and `BENCH_BATCH_SIZE` override default counts for smoke runs.
The WASM large-batch rows exceed 1 MiB of message bytes and scan top-level timestamps only.
`BENCH_WASM_BATCH_REPS` overrides their count for smoke runs.

## Scenario class fixtures

`benches/fixtures/scenarios.proto` covers bigger messages, wider field counts, non-ASCII UTF-8, and large packed arrays.
Its messages use fast-codec field kinds in one file, so the whole file keeps pure-speed generated code.
`map.proto` and `oneof.proto` cover maps and oneof and keep the generic runtime codec by design.
Values, canonical bytes, and per-fixture reps live in `benches/backends/common.ts`.
Every adapter in `benches/backends/*.ts` implements every fixture.

| Fixture | Class | Payload |
|---|---|---|
| `large` | bigger message | 64 nested items, 256 scores, notes (4455 B) |
| `wide` | wider field counts | 24 scalar fields, tags cross the 2-byte boundary at field 16 (190 B) |
| `utf8` | non-ASCII UTF-8 | CJK, emoji, accents, Arabic in text plus 8 tags (364 B) |
| `largePacked` | large packed array | 4096 mixed-width uint32 values (11612 B) |
| `maps` | maps | 8 string entries incl. a unicode key (134 B) |
| `oneof` | oneof | text case, 60-char payload (62 B) |
| `mediumUnknown` | unknown-field skipping | medium payload plus unknown fields (636 B) |
| `largeSelect` | partial decode | selective decode of name plus scores from the large payload |

`mediumUnknown` decodes the extended payload and checks the plain medium value.
Its encode expectation is the plain medium payload, since no encoder reproduces unknown fields.
`largeSelect` decodes through OxProto `select` and checks the projection.
Other backends full-decode and project the same keys, so it is an end-to-end fallback comparison.
Map labels are inserted in byte-sorted key order because google-protobuf sorts map entries on write.
Wide values avoid implicit-presence defaults because OxProto encodes explicit defaults while competitors omit them.

## Known loss backlog

Loss classes against protobufjs are recorded in `tests/bench-scenarios.test.ts`.
Winning classes carry a 0.75 median-of-3 guard.
Loss classes report without failing.
Run `BENCH_PAIRS=20 node benches/stats.ts` to refresh the numbers.
Decode runs both neutral `Uint8Array` and native Node `Buffer` input for every adapter.
Encode has no input container, so its result reports `input: null`.

## Browser bundle sizes

`npm run bundle-size` regenerates browser consumers, bundles each with esbuild for browser ESM, then writes `bundle-size-report.json`.
Every consumer bundle is minified and tree-shaken from code that completes an encode and decode round trip before measurement.
OxProto reports both `optimize=speed` and `optimize=code_size`.
The report records unminified generated TypeScript, final consumer bundles, and Medium minus Tiny deltas.
The script clears `.cache/bundle-size` first, so generated sources and bundles are not tracked.
`npm run test:bundle-size` fails when any stable report field differs from the checked-in report.
Results apply to these schemas, generator options, package versions, and bundler version.
