# Conformance status

`npm run conformance` runs the local targeted suite when no external runner is configured.
It covers unknown fields, fixed-width values, length limits, malformed varints, maps, oneof, and packed fields.
`npm run conformance:testee` starts the executable OxProto testee.
With `PROTOBUF_CONFORMANCE_RUNNER` set, `npm run conformance` invokes that runner with the testee as its argument.
The testee supports protobuf input and output for `conformance.FailureSet` and a typed subset of `protobuf_test_messages.proto3.TestAllTypesProto3`.
See `scripts/oxproto-conformance-testee.ts` for the supported field ranges and skip rules.
It does not claim official protobuf conformance.
