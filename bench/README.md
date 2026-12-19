# Benchmarks

Vitest benchmarks for the oxproto runtime only. Competitor libraries are
measured by `benches/run.ts`, not here.

## Local runs

```bash
npm ci
npm run wasm:build
npm run bench:codspeed        # CodSpeed simulation mode, no upload
npm run bench:codspeed:memory # CodSpeed memory mode, no upload
```

Only the simulation and memory instruments are used. There is no
walltime mode in this suite. The `bench` npm script is the payload that
CodSpeed executes under whichever instrument was selected, locally
through `bench:codspeed*` and in CI through the CodSpeed action.

The CodSpeed CLI is installed separately from the pinned installer at
https://codspeed.io/v5.8.0/install.sh. Simulation mode also needs the
CodSpeed fork of Valgrind in PATH (`valgrind --version` must print a
`codspeed` suffix). Both local scripts pass `--skip-upload`, so nothing
leaves the machine. Memory mode elevates through an interactive sudo
prompt for its kernel tunables, so it needs a real terminal locally and
is exercised for real by the CI workflow below.

## CI

`.github/workflows/codspeed.yml` runs both instruments on pushes and pull
requests that touch the runtime, the bench files, or the lockfile. Decode
rows that only allocate JS objects skip memory mode, where CodSpeed would
otherwise report fixed V8 bookkeeping noise instead of the operation.
Encode rows and the wasm scan rows stay in both modes.

The wasm scanner bench needs `packages/proto/wasm/oxproto.wasm`. The
workflow builds it with `scripts/install-wasm-tools.sh` and
`npm run wasm:build` before measuring, and `bench/setup.ts` fails fast
when the file is missing instead of measuring a substitute.
