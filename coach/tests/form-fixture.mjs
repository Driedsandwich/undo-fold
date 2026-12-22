// Public structure of the sample workshop form.
export function describeForm() {
  return { sections: [
    { id: "about", fields: [{ id: "attendee_name", type: "text", required: true }] },
    { id: "course", fields: [{ id: "course", type: "select", required: true }] },
    { id: "companion", fields: [
      { id: "companion", type: "radio", required: true },
      { id: "companion_name", type: "text", required: true },
      { id: "age_group", type: "select", required: true },
    ] },
    { id: "accessibility", fields: [{ id: "accessibility_needs", type: "textarea", required: false }] },
    { id: "payment", fields: [{ id: "payment_method", type: "select", required: true }] },
  ] };
}
