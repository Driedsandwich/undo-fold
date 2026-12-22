// Generated from the coach's published rules by scripts/set_addresses.mjs.
import { validateData } from "./runtime/actions.js";

export const RULES_VERSION = "1.0.0";
export const object = (properties, required = Object.keys(properties)) => ({
  type: "object", additionalProperties: false, properties, required,
});
export const id = { type: "string", minLength: 1, maxLength: 64, description: "A stable ID from the form shape." };
const counter = { type: "integer", minimum: 0, maximum: 10000 };
const field = object({
  id, type: { type: "string", minLength: 1, maxLength: 32 },
  required: { type: "boolean" }, label: { type: "string", maxLength: 120 },
}, ["id", "type", "required"]);

export const FORM_SCHEMA = object({
  sections: {
    type: "array", minItems: 1, maxItems: 24,
    items: object({ id, fields: { type: "array", minItems: 1, maxItems: 30, items: field } }),
  },
});

export const PAUSE_SCHEMA = object({
  fieldId: id,
  elapsedMs: { type: "integer", minimum: 0, maximum: 900000 },
  entries: counter,
  exits: counter,
});

export const PLAN_INPUT_SCHEMA = object({ form: FORM_SCHEMA, pause: PAUSE_SCHEMA });

export const OPERATION_SCHEMAS = {
  set_help: object({ fieldId: id }),
  offer_example: object({ fieldId: id }),
  collapse_section: object({ sectionId: id }),
  reorder_fields: object({ sectionId: id, fieldIds: {
    type: "array", minItems: 2, maxItems: 30, items: id,
    description: "All field IDs in this section, in the proposed order.",
  } }),
};

export function listOperations() {
  return { version: RULES_VERSION, operations: Object.entries(OPERATION_SCHEMAS)
    .map(([name, inputSchema]) => ({ name, inputSchema: structuredClone(inputSchema), reversible: true })) };
}

export function planForPause(args) {
  try {
    validateData(PLAN_INPUT_SCHEMA, args);
  } catch {
    return { ok: false, reason: "Only the documented form shape and pause fields are accepted." };
  }
  const { form, pause } = args;
  const sectionIds = form.sections.map(({ id }) => id);
  const fieldIds = form.sections.flatMap(({ fields }) => fields.map(({ id }) => id));
  if (new Set(sectionIds).size !== sectionIds.length || new Set(fieldIds).size !== fieldIds.length
      || !fieldIds.includes(pause.fieldId) || pause.exits > pause.entries) {
    return { ok: false, reason: "The pause and form must use consistent, unique IDs and visit counts." };
  }
  const operations = [];
  const add = (name, args, reason, rule) => operations.push({ name, args, reason, rule });
  if (pause.elapsedMs >= 8000) {
    add("set_help", { fieldId: pause.fieldId }, "A short explanation is available for the field where you paused.", 1);
    const companion = form.sections.find(({ id }) => id === "companion")?.fields;
    if (pause.fieldId === "companion" && companion?.some(({ id, type }) => id === "companion" && type === "radio")) {
      add("offer_example", { fieldId: pause.fieldId }, "An example helps explain who counts as a companion.", 2);
      if (form.sections.some(({ id, fields }) => id === "payment" && fields.some(({ id }) => id === "payment_method"))) {
        add("collapse_section", { sectionId: "payment" }, "Payment can wait while you answer the companion question.", 3);
      }
      if (companion.length === 3 && ["companion_name", "age_group"].every(target =>
        companion.some(({ id, required }) => id === target && required))) {
        add("reorder_fields", { sectionId: "companion", fieldIds: ["companion", "age_group", "companion_name"] },
          "Related required fields are easier to find next to the companion question.", 4);
      }
    }
  }
  return { ok: true, version: RULES_VERSION, operations };
}
