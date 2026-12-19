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

if (value.id !== 42n || value.name !== "Lucas") {
  throw new Error(`basic example failed: ${JSON.stringify(value)}`);
}

console.log(value);
