import * as form from "./model.mjs";
import { describeForm } from "./form-shape.mjs";
import { HELP } from "./help.mjs";

export const LOCAL_REASONS = {
  set_help: "The explanation was opened at your request.",
  offer_example: "The example was opened at your request.",
  collapse_section: "The section was folded at your request.",
  reorder_fields: "The fields were moved at your request.",
};

export class FormPage {
  constructor(render = () => {}) {
    this.state = form.createState();
    this.render = render;
  }

  update(next) {
    if (next === this.state) return;
    const previous = this.state;
    this.state = next;
    this.render(next, previous);
  }

  publicShape() {
    const shape = describeForm();
    const { fieldOrder } = form.getLayout(this.state);
    const companion = shape.sections.find(section => section.id === "companion");
    companion.fields = fieldOrder.map(id => companion.fields.find(field => field.id === id));
    return shape;
  }

  read() {
    return {
      ...this.publicShape(),
      help: { ...HELP },
      changes: Object.entries(this.state.changes).map(([id, { undo, ...change }]) => ({ id, ...structuredClone(change) })),
      layout: form.getLayout(this.state),
      version: this.state.version,
      reviewOpen: this.state.reviewed,
      missing: form.getReview(this.state).missing.map(({ id }) => id),
      sampleConfirmationShown: this.state.submitted,
    };
  }

  apply(name, args, provenance = { reason: LOCAL_REASONS[name], origin: "Assistant" }, preview) {
    const before = this.state;
    const result = form.applyChange(before, name, args, provenance);
    if (!result.ok || !result.changed) return result;
    const commit = () => {
      this.update(result.state);
      return { ok: true, changed: true, id: result.key };
    };
    if (!preview) return commit();
    return this.previewWrite?.({ key: result.key, before, after: result.state, commit, ...preview })
      ?? { ok: false, reason: "The form could not show the proposed change." };
  }

  changeView(name, { changeId }) {
    const operation = name === "undo_change" ? form.undoChange : form.toggleOriginal;
    const next = operation(this.state, changeId);
    if (next === this.state) return { ok: false, reason: "That change is no longer on the form." };
    this.update(next);
    return { ok: true, changeId };
  }

  checkSubmit(args) {
    return form.checkSubmit(this.state, args);
  }

  submit(args) {
    const check = this.checkSubmit(args);
    if (!check.ok) return check;
    this.update(form.previewConfirmation(this.state, args));
    return { ok: true, message: "Nothing was submitted. This page does not send the form anywhere." };
  }
}

export const page = new FormPage();
