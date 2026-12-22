import { listOperations, object, planForPause, PLAN_INPUT_SCHEMA } from "../rules.mjs";

export const reads = [
  {
    name: "list_operations",
    description: "List the four reversible operation names and the JSON Schema for their arguments.",
    inputSchema: object({}),
    execute: listOperations,
  },
  {
    name: "plan_for_pause",
    description: "Propose reversible help from public form structure and a pause signal. Form values are forbidden.",
    inputSchema: PLAN_INPUT_SCHEMA,
    execute: planForPause,
  },
];

export function registerActions(actions) {
  for (const read of reads) actions.register({ ...read, effect: "read", availability: "bridge", callerOrigins: ["*"] });
}
