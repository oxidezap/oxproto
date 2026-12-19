import { Medium } from "../packages/benchmark-fixtures/generated/bench.ts";
import { Tiny } from "../packages/benchmark-fixtures/generated/tiny.ts";
import { Catalog } from "../packages/benchmark-fixtures/generated/map.ts";
import { Event } from "../packages/benchmark-fixtures/generated/oneof.ts";
import {
  Large,
  LargePacked,
  Utf8Text,
  Wide,
} from "../packages/benchmark-fixtures/generated/scenarios.ts";
import { values } from "./backends/common.ts";

const sizes = {
  tiny: Tiny.encode({ id: 42n, text: "benchmark" }).length,
  medium: Medium.encode(values.medium).length,
  large: Large.encode(values.large).length,
  wide: Wide.encode(values.wide).length,
  utf8: Utf8Text.encode(values.utf8).length,
  largePacked: LargePacked.encode(values.largePacked).length,
  maps: Catalog.encode(values.maps).length,
  oneof: Event.encode(values.oneof).length,
};

console.log(JSON.stringify({ fixtures: sizes }, null, 2));
