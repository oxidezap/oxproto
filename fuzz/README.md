# Fuzzing

The Rust parser has malformed-input tests and no panic paths in its public wire operations.
`npm run fuzz:smoke` runs the deterministic malformed-input suite.
The next target is a `cargo-fuzz` harness around `next_field` with differential corpus replay against protobufjs.
