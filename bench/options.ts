// Measured through the CodSpeed CLI, never through raw vitest output
// alone. CodSpeed performs its own JIT optimization in simulation mode;
// the same options also shape plain walltime runs of `npm run bench`.
export const options = {
  warmupIterations: 32,
  warmupTime: 100,
  iterations: 32,
  time: 500,
};

/**
 * True when CodSpeed runs the memory instrument.
 *
 * That instrument sees native allocations only, not objects on the V8
 * heap. Rows that only create JS objects (protobuf decode, adapters)
 * report a fixed runtime bookkeeping instead, so they keep their
 * simulation row and skip memory mode. Encode rows and wasm scan rows
 * allocate native buffers and stay measured in both modes.
 */
export const memoryMode = process.env.CODSPEED_RUNNER_MODE === "memory";

/**
 * Operations per measured call for rows whose single operation is
 * sub-millisecond. Repeating amortizes one-off GC and cache effects so
 * the row tracks steady-state cost instead of where the last scavenge
 * happened to land.
 */
export const opsPerSample = 100;

/** Run `operation` {@link opsPerSample} times. */
export function repeat(operation: () => void, count = opsPerSample): void {
  for (let i = 0; i < count; i++) operation();
}
