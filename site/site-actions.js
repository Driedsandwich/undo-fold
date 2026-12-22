import { describeForm, FIELD_IDS, SECTION_IDS } from "./form-shape.mjs";
import { object, OPERATION_SCHEMAS } from "./coach-rules.mjs";
import { page } from "./page.mjs";

const actionDescriptions = {
  set_help: "On request, open the fixed explanation for a field. Reversible.",
  offer_example: "On request, show the companion example. Reversible.",
  collapse_section: "On request, fold a section without editing its inputs. Reversible.",
  reorder_fields: "On request, reorder the companion fields. Use the companion section's full list with companion first. Reversible.",
  undo_change: "On request, undo a change. Use its ID from review_inputs.",
  show_original: "On request, switch a change between original and adapted views. Use its ID from review_inputs.",
  review_inputs: "Read field IDs, fixed help, required-field status, current changes and version. For exact answers or to review before submitting, direct the visitor to Review all inputs on the page.",
  preview_confirmation: "On request, show the local confirmation preview. Requires the visitor to use Review all inputs and the current version from review_inputs. Nothing is submitted.",
};

export const changeIds = [...FIELD_IDS.map(id => `help-${id}`), ...SECTION_IDS, "example", "move"];

const schemas = structuredClone(OPERATION_SCHEMAS);
export const inlineReviewActions = Object.keys(schemas);
schemas.set_help.properties.fieldId = { ...schemas.set_help.properties.fieldId, enum: FIELD_IDS };
schemas.offer_example.properties.fieldId = { ...schemas.offer_example.properties.fieldId, enum: ["companion"] };
schemas.collapse_section.properties.sectionId = { ...schemas.collapse_section.properties.sectionId, enum: SECTION_IDS };
schemas.reorder_fields.properties.sectionId = { ...schemas.reorder_fields.properties.sectionId, enum: ["companion"] };
schemas.reorder_fields.properties.fieldIds.items = { ...schemas.reorder_fields.properties.fieldIds.items, enum: ["companion", "companion_name", "age_group"] };
schemas.reorder_fields.properties.fieldIds.minItems = 3;
schemas.reorder_fields.properties.fieldIds.maxItems = 3;
const changeSchema = object({ changeId: {
  type: "string", enum: changeIds, description: "A change ID returned by review_inputs.",
} });

export function registerActions(actions, formPage = page, { provenance, schedulePreview } = {}) {
  const register = (name, effect, inputSchema, execute) =>
    actions.register({ name, description: actionDescriptions[name], effect, inputSchema, execute });

  for (const [name, schema] of Object.entries(schemas)) {
    register(name, "write", schema, (args, { signal } = {}) =>
      formPage.apply(name, args, provenance, provenance ? undefined : { signal, schedulePreview }));
  }
  for (const name of ["undo_change", "show_original"]) {
    register(name, "write", changeSchema, args => formPage.changeView(name, args));
  }
  register("review_inputs", "read", object({}), () => formPage.read());
  actions.register({ name: "describe_form", description: "Read the published form structure and field requirements.",
    effect: "read", inputSchema: object({}), execute: describeForm });
  register("preview_confirmation", "irreversible", object({ expectedVersion: {
    type: "integer", minimum: 0, description: "The current form version returned by review_inputs.",
  } }), args => formPage.submit(args));
}
