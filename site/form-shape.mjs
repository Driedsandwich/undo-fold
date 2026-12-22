const sections = [
  ["about", [["attendee_name", "text", true, "Your name"]]],
  ["course", [["course", "select", true, "Course choice"]]],
  ["companion", [
    ["companion", "radio", true, "Bringing a companion?"],
    ["companion_name", "text", true, "Companion name"],
    ["age_group", "select", true, "Age group"],
  ]],
  ["accessibility", [["accessibility_needs", "textarea", false, "Accessibility needs"]]],
  ["payment", [["payment_method", "select", true, "Payment method"]]],
];

export const FIELDS = Object.freeze(sections.flatMap(([, rows]) => rows.map(([id, type, required, label]) =>
  Object.freeze({ id, type, required, label, companionOnly: ["companion_name", "age_group"].includes(id),
    sampleChoices: ["course", "payment_method"].includes(id) }))));

export const FIELD_IDS = Object.freeze(FIELDS.map(({ id }) => id));
export const SECTION_IDS = Object.freeze(sections.map(([id]) => id));
export const ORIGINAL_ORDER = Object.freeze(sections.find(([id]) => id === "companion")[1].map(([id]) => id));

export function describeForm() {
  return {
    sections: sections.map(([id, fields]) => ({ id, fields: fields.map(([id, type, required]) => ({ id, type, required })) })),
  };
}
