import { describeForm } from "../form-shape.mjs";

export function registerActions(actions) {
  actions.register({
    name: "describe_form",
    description: "Read the published form's section and field IDs, order, types, and required flags.",
    availability: "bridge",
    effect: "read",
    callerOrigins: ["*"],
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    execute: describeForm,
  });
}
