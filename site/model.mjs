import { FIELDS, FIELD_IDS, ORIGINAL_ORDER, SECTION_IDS } from "./form-shape.mjs";

export const PAUSE_MS = 8_000;

export const SAMPLE_VALUES = Object.freeze({
  attendee_name: "Riley Chen",
  course: "Bookbinding basics",
  companion: "Yes",
  companion_name: "Avery Morgan",
  age_group: "Adult",
  accessibility_needs: "",
  payment_method: "Card at the venue",
});

const ORIGINAL = Object.freeze({});
const DEFAULT_SECTIONS = Object.freeze({ about: false, course: false, companion: true, accessibility: false, payment: true });

export function createState() {
  return {
    inputs: { ...SAMPLE_VALUES },
    adaptive: true,
    pauseUsed: false,
    signal: null,
    changes: ORIGINAL,
    sections: DEFAULT_SECTIONS,
    overrides: {},
    version: 0,
    reviewed: false,
    submitted: false,
  };
}

export function setInput(state, id, value) {
  if (!FIELD_IDS.includes(id) || typeof value !== "string" || state.inputs[id] === value) return state;
  return {
    ...state,
    inputs: { ...state.inputs, [id]: value },
    version: state.version + 1,
    reviewed: false,
    submitted: false,
  };
}

export function isSampleValue(state, id) {
  const field = FIELDS.find((item) => item.id === id);
  const value = state.inputs[id];
  return Boolean(value && (field?.sampleChoices || value === SAMPLE_VALUES[id]));
}

export function setAdaptive(state, adaptive) {
  if (state.adaptive === adaptive) return state;
  return { ...state, adaptive, pauseUsed: false, changes: ORIGINAL, overrides: {} };
}

export function canObservePause(state) {
  return state.adaptive && !state.pauseUsed;
}

export function rearmPause(state) {
  return state.pauseUsed ? { ...state, pauseUsed: false } : state;
}

export function applyPause(state, signal) {
  if (!state.adaptive || !FIELD_IDS.includes(signal.fieldId)) return state;
  if (signal.source === "focus") {
    if (state.pauseUsed || signal.elapsedMs < PAUSE_MS) return state;
  } else if (signal.source !== "demo") {
    return state;
  }
  return { ...state, pauseUsed: true, signal: { ...signal } };
}

export function changeKey(name, args) {
  switch (name) {
    case "set_help": return `help-${args.fieldId}`;
    case "offer_example": return "example";
    case "collapse_section": return args.sectionId;
    case "reorder_fields": return "move";
    default: return "";
  }
}

export function applyChange(state, name, args, source) {
  const allowed = {
    set_help: () => FIELD_IDS.includes(args.fieldId),
    offer_example: () => args.fieldId === "companion",
    collapse_section: () => SECTION_IDS.includes(args.sectionId),
    reorder_fields: () => args.sectionId === "companion" && Array.isArray(args.fieldIds)
      && args.fieldIds.length === ORIGINAL_ORDER.length && args.fieldIds[0] === "companion"
      && ORIGINAL_ORDER.every(id => args.fieldIds.includes(id)),
  };
  if (!Object.hasOwn(allowed, name) || !allowed[name]()) return { ok: false, reason: "That operation does not fit this form." };
  const key = changeKey(name, args);
  const previous = state.changes[key];
  if (name === "collapse_section" && !state.sections[args.sectionId] && !previous) return { ok: true, changed: false };
  const change = { name, args: structuredClone(args), ...source, mode: "adapted" };
  if (source.origin === "Assistant" && previous) {
    const override = state.overrides[key];
    if (previous.mode === "adapted" && !override && (name !== "reorder_fields"
        || previous.args.fieldIds.every((id, index) => id === args.fieldIds[index]))) {
      return { ok: true, changed: false };
    }
    change.undo = { change: previous, override };
  }
  const overrides = { ...state.overrides };
  delete overrides[key];
  return { ok: true, changed: true, key, state: { ...state, changes: { ...state.changes, [key]: change }, overrides } };
}

export function getLayout(state) {
  const adapted = (key) => state.changes[key]?.mode === "adapted";
  const hasCompanion = state.inputs.companion === "Yes";
  const sections = Object.fromEntries(SECTION_IDS.map(id => [
    id, adapted(id) ? Boolean(state.overrides[id]) : state.sections[id],
  ]));
  return {
    hasCompanion,
    exampleOpen: adapted("example"),
    fieldsMoved: hasCompanion && adapted("move"),
    fieldOrder: adapted("move") ? [...state.changes.move.args.fieldIds] : [...ORIGINAL_ORDER],
    help: FIELD_IDS.filter(id => adapted(`help-${id}`)),
    sections,
    paymentOpen: sections.payment,
  };
}

export function toggleSection(state, sectionId) {
  if (!SECTION_IDS.includes(sectionId)) return state;
  if (state.changes[sectionId]?.mode === "adapted") {
    return { ...state, overrides: { ...state.overrides, [sectionId]: !state.overrides[sectionId] } };
  }
  return { ...state, sections: { ...state.sections, [sectionId]: !state.sections[sectionId] } };
}

export const togglePayment = (state) => toggleSection(state, "payment");

export function undoChange(state, key) {
  if (!Object.hasOwn(state.changes, key)) return state;
  const { undo } = state.changes[key];
  const changes = { ...state.changes };
  const overrides = { ...state.overrides };
  if (undo) changes[key] = undo.change;
  else delete changes[key];
  if (undo?.override !== undefined) overrides[key] = undo.override;
  else delete overrides[key];
  return { ...state, changes, overrides };
}

export function toggleOriginal(state, key) {
  if (!Object.hasOwn(state.changes, key)) return state;
  const change = state.changes[key];
  const overrides = { ...state.overrides };
  delete overrides[key];
  return {
    ...state, overrides,
    changes: { ...state.changes, [key]: { ...change, mode: change.mode === "original" ? "adapted" : "original" } },
  };
}

export function getReview(state) {
  const hasCompanion = state.inputs.companion === "Yes";
  const rows = FIELDS.filter((field) => !field.companionOnly || hasCompanion).map((field) => {
    const value = state.inputs[field.id];
    return {
      id: field.id,
      label: field.label,
      value,
      sample: isSampleValue(state, field.id),
      missing: Boolean(field.required && !value.trim()),
    };
  });
  return {
    rows,
    missing: rows.filter((row) => row.missing),
  };
}

export function reviewInputs(state) {
  return { ...state, reviewed: true };
}

export function checkSubmit(state, { expectedVersion } = {}) {
  if (expectedVersion !== state.version) return { ok: false, reason: "The inputs changed. Review the current version." };
  if (!state.reviewed) return { ok: false, reason: "Use Review all inputs before submitting the sample." };
  if (state.submitted) return { ok: false, reason: "The sample confirmation is already shown." };
  if (getReview(state).missing.length) return { ok: false, reason: "Fill in all required inputs and review again." };
  return { ok: true };
}

export function previewConfirmation(state, args = { expectedVersion: state.version }) {
  if (!checkSubmit(state, args).ok) return state;
  return { ...state, submitted: true };
}
