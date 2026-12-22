import {
  PAUSE_MS, SAMPLE_VALUES, applyPause, canObservePause, getLayout, getReview,
  rearmPause, reviewInputs, setAdaptive, setInput, toggleSection,
} from "./model.mjs";
import { describeForm, FIELD_IDS, FIELDS, SECTION_IDS } from "./form-shape.mjs";
import { page } from "./page.mjs";
import { HELP } from "./help.mjs";
import { addresses } from "./addresses.mjs";
import { RULES_VERSION, planForPause } from "./coach-rules.mjs";
import { preparePlan } from "./plan.mjs";
import { createPeerCalls, pausePayload, requestLanguages } from "./peers.mjs";
import { AssistantMount, askDialog } from "./site.js";
import { explainPause, hasKey, runTranslation } from "./agent-events.mjs";

const byId = id => document.getElementById(id);
const fromTemplate = id => byId(id).content.firstElementChild.cloneNode(true);
const WRITE_PREVIEW_MS = 2500;
const staleWrite = "The form changed before the assistant could apply this change.";
const notes = new Map();
const fieldParts = new Map();
const sectionNotes = new Map();
const assistantNotes = new Map();
const fieldSections = new Map(describeForm().sections.flatMap(({ id, fields }) =>
  fields.map(field => [field.id, id])));
const entries = [];
const visits = new Map(FIELD_IDS.map(id => [id, { entries: 0, exits: 0 }]));
const titles = {
  set_help: "Explanation opened", offer_example: "Example opened",
  collapse_section: "Section collapsed", reorder_fields: "Fields moved",
};
const originals = {
  set_help: "Original view: the explanation was hidden.",
  offer_example: "Original view: the example was hidden.",
  collapse_section: "Original view: this section was open.",
  reorder_fields: "Original view: the companion fields were below Payment.",
};
let pauseTimer;
let statusTimer;
let focusedField;
let pauseStarted;
let pendingPause;
let pendingTranslation;
let cancelPendingWrite;

function announce(message, visible = true) {
  clearTimeout(statusTimer);
  byId("status-message").textContent = message;
  if (visible) byId("status").classList.add("is-visible");
  else byId("status").classList.remove("is-visible");
  statusTimer = setTimeout(() => {
    byId("status").classList.remove("is-visible");
    byId("status-message").textContent = "";
  }, 4500);
}

function setExpanded(buttonId, open) {
  const button = byId(buttonId);
  button.setAttribute("aria-expanded", String(open));
  byId(button.getAttribute("aria-controls")).hidden = !open;
}

function record(destination, fields, detail) {
  entries.push({ ...destination, timestamp: new Date().toISOString(), fields, detail, enteredValues: 0 });
  const entry = entries.at(-1);
  const row = document.createElement("li");
  const time = document.createElement("time");
  time.dateTime = entry.timestamp;
  time.textContent = entry.timestamp;
  row.append(time, ` · ${entry.brand} (${entry.url}) · ${entry.fields}: ${entry.detail}`);
  byId("ledger-entries").append(row);
  byId("ledger-entries").hidden = false;
  byId("ledger-empty").hidden = true;
  const shared = `${entries.reduce((sum, item) => sum + item.enteredValues, 0)} entered values shared`;
  byId("ledger-zero").textContent = shared;
  byId("ledger-zero-top").textContent = shared;
}

function showCheck(check) {
  const match = check.allowed ? "" : " · call stopped";
  byId("peer-check").textContent = `${check.verdict}${match} · fingerprint ${check.fingerprint || "unavailable"} · ${check.url}`;
}

const peerCalls = createPeerCalls({
  consent: ({ destination, title, sentence, details, request, signal }) => askDialog({
    title, sentence, details: { Network: destination.brand, Destination: destination.url, ...details },
    exact: request ? JSON.stringify(request, null, 2) : undefined,
    confirm: "Allow this request", decline: "Skip this request", signal,
  }),
  record,
  showCheck,
  translate: (...args) => runTranslation(AssistantMount.engine, ...args),
});

function pauseDescription(signal) {
  if (signal.source === "demo") return "The pause demo simulated an 8-second pause.";
  return `You paused on ${signal.fieldId} for ${Math.floor(signal.elapsedMs / 1000)} seconds.`;
}

function causeLine(signal) {
  if (signal.source === "demo") return "Changed because of the simulated 8-second pause.";
  return `Changed because you paused here for ${Math.floor(signal.elapsedMs / 1000)} s.`;
}

function sourceHost(url) {
  try {
    const { hostname } = new URL(url);
    return /^(localhost|127\.|\[::1\])/.test(hostname) ? "" : ` · from ${hostname}`;
  } catch { return ""; }
}

function noteContainer(key, change) {
  if (change.name === "set_help") return fieldParts.get(change.args.fieldId).note;
  if (change.name === "collapse_section") return sectionNotes.get(change.args.sectionId);
  return byId(`${key}-note`);
}

function hiddenTargetSection(change, layout) {
  // Keep the assistant's change and Undo within reach when its target is hidden.
  if (change?.origin !== "Assistant" || change.name === "collapse_section") return null;
  const field = FIELDS.find(({ id }) => id === change.args.fieldId);
  const section = fieldSections.get(field?.id) ?? "companion";
  if (!layout.hasCompanion && (field?.companionOnly || change.name === "reorder_fields")) return section;
  if (field?.companionOnly && !layout.fieldsMoved) return null;
  return layout.sections[section] ? null : section;
}

function changeFocus(change) {
  if (change.name === "collapse_section") return byId(`${change.args.sectionId}-toggle`);
  const hiddenSection = hiddenTargetSection(change, getLayout(page.state));
  if (hiddenSection) return byId(`${hiddenSection}-toggle`);
  return byId(change.args.fieldId === "companion" || change.name === "reorder_fields"
    ? "companion-yes" : change.args.fieldId);
}

function makeNote(key, change) {
  const note = fromTemplate("change-template");
  const undo = note.querySelector('[data-action="undo"]');
  const previewButton = note.querySelector('[data-action="preview"]');
  const whyButton = note.querySelector('[data-action="why"]');
  const preview = note.querySelector("[data-preview]");
  const trigger = note.querySelector("[data-trigger]");
  trigger.id = `${key}-trigger`;
  whyButton.setAttribute("aria-controls", trigger.id);
  note.dataset.change = key;
  undo.addEventListener("click", () => {
    const current = page.state.changes[key];
    page.changeView("undo_change", { changeId: key });
    changeFocus(current)?.focus();
    announce("Change undone.");
  });
  previewButton.addEventListener("click", () => page.changeView("show_original", { changeId: key }));
  whyButton.addEventListener("click", () => {
    trigger.hidden = !trigger.hidden;
    whyButton.setAttribute("aria-expanded", String(!trigger.hidden));
  });
  noteContainer(key, change).append(note);
  return { note, preview, previewButton, trigger, whyButton };
}

function describeWrite(change, before, after) {
  const { name, args } = change;
  const fieldLabel = id => FIELDS.find(field => field.id === id).label;
  if (name === "set_help") return `${fieldLabel(args.fieldId)}: explanation from hidden to shown.`;
  if (name === "offer_example") return `“${fieldLabel(args.fieldId)}”: example from hidden to shown.`;
  if (name === "collapse_section") {
    const title = byId(`${args.sectionId}-heading`).textContent.trim();
    const section = state => getLayout(state).sections[args.sectionId] ? "open" : "folded";
    return `${title}: section from ${section(before)} to ${section(after)}.`;
  }
  const order = state => {
    const location = state.changes.move?.mode === "adapted" ? "beneath the question" : "below Payment";
    return `${getLayout(state).fieldOrder.slice(1).map(fieldLabel).join(", ")} (${location})`;
  };
  return `Companion fields: after “${fieldLabel(args.fieldIds[0])}”, change from ${order(before)} to ${order(after)}.`;
}

function scheduleWrite(apply) {
  let timer;
  // Give the browser a paint opportunity before starting the preview timer.
  let frame = requestAnimationFrame(() => {
    frame = requestAnimationFrame(() => { timer = setTimeout(apply, WRITE_PREVIEW_MS); });
  });
  return () => {
    cancelAnimationFrame(frame);
    clearTimeout(timer);
  };
}

function previewWrite({ key, before, after, commit, signal, schedulePreview = scheduleWrite }) {
  if (signal?.aborted) return { ok: false, reason: "The assistant's request was cancelled." };
  if (cancelPendingWrite) return { ok: false, reason: "Another assistant change is already waiting on the form." };
  const change = after.changes[key];
  const existing = notes.get(key);
  const elements = existing ?? makeNote(key, change);
  const { note } = elements;
  const home = note.parentElement;
  const wasHidden = note.hidden;
  const previousLabel = note.getAttribute("aria-label");
  const hiddenSection = hiddenTargetSection(change, getLayout(before));
  const container = hiddenSection && assistantNotes.get(hiddenSection);
  const proposal = note.querySelector("[data-proposal]");
  const stop = note.querySelector('[data-action="stop"]');
  const description = describeWrite(change, before, after);
  if (container && !container.contains(note)) container.append(note);
  if (container) container.hidden = false;
  note.hidden = false;
  note.setAttribute("data-pending", "");
  note.setAttribute("aria-label", "Proposed form change");
  proposal.textContent = description;
  proposal.hidden = stop.hidden = false;
  note.scrollIntoView({ block: "nearest", behavior: "instant" });
  const announcement = `${description} Select Stop to cancel.`;
  announce(announcement, false);

  return new Promise(resolve => {
    let unschedule;
    const finish = reason => {
      if (cancelPendingWrite !== finish) return;
      if (before !== page.state) reason ||= staleWrite;
      cancelPendingWrite = undefined;
      unschedule?.();
      signal?.removeEventListener("abort", abort);
      stop.removeEventListener("click", decline);
      const restoreFocus = document.activeElement === stop;
      const destination = reason ? home : noteContainer(key, change);
      if (note.parentElement !== destination) destination.append(note);
      if (container) container.hidden = !container.firstElementChild;
      note.removeAttribute("data-pending");
      proposal.textContent = "";
      proposal.hidden = stop.hidden = true;
      note.hidden = wasHidden;
      if (reason) {
        if (previousLabel) note.setAttribute("aria-label", previousLabel);
        if (!existing) note.remove();
        if (restoreFocus) changeFocus(change)?.focus({ preventScroll: true });
        if (byId("status-message").textContent === announcement) announce(reason, false);
        resolve({ ok: false, reason });
      } else {
        notes.set(key, elements);
        const receipt = commit();
        if (restoreFocus) note.querySelector('[data-action="undo"]').focus({ preventScroll: true });
        if (byId("status-message").textContent === announcement) announce("Changed by the assistant. Undo is available.", false);
        resolve(receipt);
      }
    };
    const decline = () => finish("The visitor stopped the change.");
    const abort = () => finish("The assistant's request was cancelled.");
    cancelPendingWrite = finish;
    stop.addEventListener("click", decline);
    signal?.addEventListener("abort", abort, { once: true });
    unschedule = schedulePreview(() => finish());
  });
}

function renderLayout() {
  const state = page.state;
  const layout = getLayout(state);
  const companionFields = byId("companion-fields");
  const focused = companionFields.contains(document.activeElement) ? document.activeElement : null;
  const target = byId(layout.fieldsMoved ? "moved-fields" : "original-fields");
  if (target !== companionFields.parentElement) target.append(companionFields);
  const orderedRows = layout.fieldOrder.slice(1).map(id => byId(id).closest(".input-row"));
  if (orderedRows[0] !== companionFields.firstElementChild) companionFields.append(...orderedRows);
  if (focused && layout.hasCompanion && document.activeElement !== focused) focused.focus({ preventScroll: true });

  byId("companion-example").hidden = !layout.exampleOpen;
  byId("original-companion-panel").hidden = !layout.hasCompanion || layout.fieldsMoved;
  byId("companion_name").disabled = byId("age_group").disabled = !layout.hasCompanion;
  for (const section of SECTION_IDS) setExpanded(`${section}-toggle`, layout.sections[section]);
  byId("payment-summary").hidden = layout.paymentOpen;
  byId("adaptive-toggle").setAttribute("aria-checked", String(state.adaptive));
  byId("adaptive-state").textContent = state.adaptive ? "On" : "Off";
  byId("pause-hint").hidden = !canObservePause(state);
  const companionDescriptions = [
    layout.exampleOpen && "companion-example",
    canObservePause(state) && "pause-hint",
    layout.help.includes("companion") && "field-help-companion",
  ].filter(Boolean);
  if (companionDescriptions.length) byId("companion-question").setAttribute("aria-describedby", companionDescriptions.join(" "));
  else byId("companion-question").removeAttribute("aria-describedby");

  const example = byId("companion-example");
  const exampleNote = byId("example-note");
  const moveNote = byId("move-note");
  const companionPanel = byId("companion-panel");
  if (hiddenTargetSection(state.changes.example, layout)) {
    const destination = assistantNotes.get("companion");
    if (example.parentElement !== destination) destination.append(example, exampleNote);
  } else if (example.parentElement !== companionPanel) {
    byId("moved-fields").before(example, exampleNote);
  }
  const moveDestination = hiddenTargetSection(state.changes.move, layout)
    ? assistantNotes.get("companion") : companionPanel;
  if (moveNote.parentElement !== moveDestination) moveDestination.append(moveNote);

  for (const [id, elements] of notes) {
    if (state.changes[id]) continue;
    elements.note.remove();
    notes.delete(id);
  }
  for (const [id, change] of Object.entries(state.changes)) {
    if (!notes.has(id)) notes.set(id, makeNote(id, change));
    const { note, preview, previewButton, trigger, whyButton } = notes.get(id);
    const hiddenSection = hiddenTargetSection(change, layout);
    const field = FIELDS.find(({ id }) => id === change.args.fieldId);
    const title = hiddenSection && change.name === "set_help"
      ? `${titles[change.name]} for ${field.label}` : titles[change.name];
    const isOriginal = change.mode === "original";
    note.hidden = id === "move" && !layout.hasCompanion && !hiddenSection;
    note.setAttribute("aria-label", `Why this changed: ${title}`);
    note.querySelector("[data-decision]").textContent = title;
    note.querySelector("[data-reason]").textContent = change.signal
      ? `${causeLine(change.signal)} ${change.reason}` : change.reason;
    note.querySelector("[data-source]").textContent = change.rule
      ? `${change.origin}${sourceHost(change.url)} · Rule ${change.rule} · v${change.version}`
      : change.origin === "Assistant" ? "Changed by the assistant." : change.origin;
    preview.hidden = !isOriginal;
    preview.textContent = originals[change.name];
    previewButton.textContent = isOriginal ? "Show adapted" : "Show original";
    whyButton.hidden = !change.signal;
    trigger.textContent = change.signal
      ? `${pauseDescription(change.signal)}${change.rule ? ` Source: ${change.url} · v${change.version}.` : ""}` : "";
  }

  for (const [id, parts] of fieldParts) {
    parts.help.hidden = !layout.help.includes(id);
    const hiddenSection = hiddenTargetSection(state.changes[`help-${id}`], layout);
    if (hiddenSection) {
      const destination = assistantNotes.get(hiddenSection);
      if (parts.help.parentElement !== destination) destination.append(parts.help, parts.note);
    } else if (parts.help.parentElement !== parts.home) {
      if (id === "companion") byId("pause-hint").after(parts.help, parts.note);
      else parts.home.append(parts.help, parts.note);
    }
    parts.translate.hidden = state.signal?.fieldId !== id;
    if (id !== "companion") {
      if (parts.help.hidden) byId(id).removeAttribute("aria-describedby");
      else byId(id).setAttribute("aria-describedby", parts.help.id);
    }
  }
  for (const container of assistantNotes.values()) container.hidden = !container.firstElementChild;
}

function renderInputMarkers() {
  const { state } = page;
  for (const [id, field, label] of [
    ["about-toggle", "attendee_name", "About you"], ["course-toggle", "course", "Course choice"],
  ]) {
    const complete = Boolean(state.inputs[field].trim());
    const button = byId(id);
    button.dataset.complete = String(complete);
    button.setAttribute("aria-label", `${label}: ${complete ? "filled in" : "incomplete"}`);
  }
}

function renderReview() {
  const { state } = page;
  byId("review-panel").hidden = !state.reviewed;
  byId("review-button").setAttribute("aria-expanded", String(state.reviewed));
  byId("submit-result").hidden = !state.submitted;
  const list = byId("review-list");
  list.replaceChildren();
  if (!state.reviewed) return;
  const { rows, missing } = getReview(state);
  for (const row of rows) {
    const item = document.createElement("div");
    const label = document.createElement("dt");
    const value = document.createElement("dd");
    label.textContent = row.label;
    value.textContent = row.missing ? "Required field" : (row.value.trim() ? row.value : "Not entered");
    item.append(label, value);
    list.append(item);
  }
  byId("review-message").textContent = missing.length
    ? `Fill in the required fields, then review again: ${missing.map(row => row.label).join(", ")}.`
    : "Submit shows a confirmation on this page.";
  byId("submit-button").disabled = missing.length > 0 || state.submitted;
}

function fieldId(target) {
  return target?.name === "companion-choice" ? "companion" : FIELD_IDS.includes(target?.id) ? target.id : null;
}

function startPauseTimer() {
  clearTimeout(pauseTimer);
  if (!canObservePause(page.state) || document.hidden || !focusedField) return;
  pauseStarted = performance.now();
  pauseTimer = setTimeout(checkPause, PAUSE_MS);
}

function checkPause() {
  if (!canObservePause(page.state) || document.hidden || fieldId(document.activeElement) !== focusedField) return;
  const elapsed = Math.floor(performance.now() - pauseStarted);
  if (elapsed < PAUSE_MS) {
    pauseTimer = setTimeout(checkPause, PAUSE_MS - elapsed);
    return;
  }
  void finishPause("focus", focusedField, Math.min(elapsed, 900000));
}

function applyVisits(target) {
  const next = fieldId(target);
  if (next !== focusedField) {
    if (focusedField && canObservePause(page.state)) {
      const count = visits.get(focusedField);
      count.exits = Math.min(count.exits + 1, count.entries);
    }
    focusedField = next;
    if (next && canObservePause(page.state)) {
      const count = visits.get(next);
      count.entries = Math.min(count.entries + 1, 10000);
    }
  }
  startPauseTimer();
}

function applyPlan(plan, signal, live) {
  const peer = addresses.coach;
  const calls = preparePlan(page, plan, signal.fieldId, {
    origin: live ? peer.brand : `${peer.brand} · local rules copy`, url: peer.url, signal,
  });
  const receipts = calls.map(call => call());
  announce(receipts.length ? `${receipts.length} reversible changes applied.` : "No new form changes were needed.");
  if (receipts.length) requestAnimationFrame(() => showFirstChange());
  return receipts.length;
}

function showFirstChange() {
  const note = document.querySelector(".change-note:not([hidden])");
  if (!note) return;
  const box = note.getBoundingClientRect();
  if (box.top >= 0 && box.bottom <= window.innerHeight) return;
  const calm = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  note.scrollIntoView({ block: "center", behavior: calm ? "auto" : "smooth" });
}

async function finishPause(source, id, elapsedMs) {
  const signal = { source, fieldId: id, elapsedMs, ...visits.get(id) };
  const next = applyPause(page.state, signal);
  if (next === page.state) return;
  pendingPause?.abort();
  pendingTranslation?.abort();
  for (const parts of fieldParts.values()) {
    parts.result.hidden = true;
    parts.message.textContent = "";
    parts.explanation.hidden = true;
  }
  page.update(next);
  const controller = new AbortController();
  pendingPause = controller;
  const live = source === "focus" && byId("live-coach").checked;
  const engine = AssistantMount.engine;
  const explain = live && hasKey(engine);
  try {
    const form = page.publicShape();
    const plan = live ? await peerCalls.coach(signal, controller.signal, explain, form) : planForPause(pausePayload(signal, form));
    if (controller.signal.aborted) return;
    if (applyPlan(plan, signal, live) && explain) {
      const explanation = await explainPause(engine, plan, AbortSignal.any([controller.signal, AbortSignal.timeout(20000)]));
      if (!controller.signal.aborted && explanation) {
        const panel = fieldParts.get(id).explanation;
        panel.textContent = `AI explanation: ${explanation}`;
        panel.hidden = false;
      }
    }
  } catch (error) {
    if (!controller.signal.aborted) announce(error.message);
  } finally {
    if (pendingPause === controller) pendingPause = null;
  }
}

async function translateHelp(id, parts) {
  if (!hasKey(AssistantMount.engine)) {
    parts.message.textContent = "Choose a model and add your key in AI model settings first.";
    return;
  }
  if (page.state.signal?.fieldId !== id || !getLayout(page.state).help.includes(id)) return;
  pendingTranslation?.abort();
  const controller = new AbortController();
  pendingTranslation = controller;
  parts.result.hidden = true;
  parts.message.textContent = "";
  try {
    const text = await peerCalls.lingo(id, parts.language.value, controller.signal);
    if (controller.signal.aborted) return;
    parts.result.textContent = `${addresses.lingo.brand} translation · Unverified: ${text}`;
    parts.result.hidden = false;
  } catch (error) {
    if (!controller.signal.aborted) parts.message.textContent = error.message;
  } finally {
    if (pendingTranslation === controller) pendingTranslation = null;
  }
}

for (const [id, value] of Object.entries(SAMPLE_VALUES)) {
  if (id === "companion") {
    byId("companion-yes").checked = value === "Yes";
    byId("companion-no").checked = value === "No";
  } else {
    byId(id).value = value;
  }
  const help = document.createElement("div");
  help.className = "field-help";
  help.id = `field-help-${id}`;
  const text = document.createElement("p");
  text.textContent = HELP[id];
  const translation = fromTemplate("translation-template");
  const explanation = document.createElement("p");
  explanation.hidden = true;
  help.append(text, explanation, translation);
  const note = document.createElement("div");
  note.className = "field-change";
  const parts = {
    help, note, translate: translation, explanation,
    home: id === "companion" ? byId("companion-panel") : byId(id).closest(".input-row"),
    language: translation.querySelector("[data-language]"),
    message: translation.querySelector("[data-translation-status]"),
    result: translation.querySelector("[data-translation-result]"),
  };
  for (const language of requestLanguages) {
    const option = document.createElement("option");
    option.value = option.textContent = language;
    parts.language.append(option);
  }
  translation.querySelector("[data-translate]").addEventListener("click", () => void translateHelp(id, parts));
  fieldParts.set(id, parts);
  if (id === "companion") byId("pause-hint").after(help, note);
  else parts.home.append(help, note);
}
for (const section of SECTION_IDS) {
  const button = byId(`${section}-toggle`);
  const note = section === "payment" ? byId("payment-note") : document.createElement("div");
  if (section !== "payment") byId(`${section}-panel`).after(note);
  sectionNotes.set(section, note);
  const assistantNote = document.createElement("div");
  assistantNote.className = "panel-body assistant-changes";
  note.after(assistantNote);
  assistantNotes.set(section, assistantNote);
  button.addEventListener("click", () => page.update(toggleSection(page.state, section)));
}

page.previewWrite = previewWrite;
page.render = (next, previous) => {
  cancelPendingWrite?.(staleWrite);
  if (next.inputs !== previous.inputs) renderInputMarkers();
  if (next.reviewed !== previous.reviewed || next.submitted !== previous.submitted) renderReview();
  if (next.submitted && !previous.submitted) announce("Nothing was submitted. This page does not send the form anywhere.");
  if (next.changes !== previous.changes || next.sections !== previous.sections || next.overrides !== previous.overrides
      || next.signal !== previous.signal || next.adaptive !== previous.adaptive || next.pauseUsed !== previous.pauseUsed
      || next.inputs.companion !== previous.inputs.companion) renderLayout();
};
byId("adaptive-toggle").addEventListener("click", () => {
  clearTimeout(pauseTimer);
  pendingPause?.abort();
  pendingTranslation?.abort();
  page.update(setAdaptive(page.state, !page.state.adaptive));
  for (const counts of visits.values()) { counts.entries = 0; counts.exits = 0; }
  announce(page.state.adaptive ? "Adaptive help is on." : "Adaptive help is off. Form layout restored.");
});
byId("live-coach").addEventListener("change", () => {
  pendingPause?.abort();
  page.update(rearmPause(page.state));
  startPauseTimer();
});
byId("try-pause").addEventListener("click", () => {
  clearTimeout(pauseTimer);
  if (!page.state.adaptive) {
    announce("Turn on Adaptive help to try the pause demo.");
    return;
  }
  if (!getLayout(page.state).sections.companion) page.update(toggleSection(page.state, "companion"));
  void finishPause("demo", "companion", PAUSE_MS);
});

const signup = byId("signup");
signup.addEventListener("focusin", event => applyVisits(event.target));
signup.addEventListener("focusout", event => applyVisits(event.relatedTarget));
signup.addEventListener("keydown", startPauseTimer);
signup.addEventListener("click", startPauseTimer);
document.addEventListener("visibilitychange", startPauseTimer);
signup.addEventListener("input", event => {
  const id = fieldId(event.target);
  if (!id) return;
  startPauseTimer();
  const previous = page.state;
  page.update(setInput(previous, id, event.target.value));
  if (previous.reviewed && !page.state.reviewed) announce("Inputs changed. Review them again before submitting.");
});
signup.addEventListener("submit", event => event.preventDefault());

byId("review-button").addEventListener("click", () => {
  page.update(reviewInputs(page.state));
  byId("review-title").focus();
  announce("All current inputs are shown for review.");
});
for (const id of ["open-words", "open-words-list"]) byId(id).addEventListener("click", () => {
  byId("words").open = true;
  byId("ledger-heading").focus();
});
byId("submit-button").addEventListener("click", async () => {
  const args = { expectedVersion: page.state.version };
  const item = { action: "preview_confirmation", effect: "irreversible", origin: new URL(document.URL).origin, arguments: args };
  try {
    if (!await AssistantMount.review([item])) return;
    const result = page.submit(args);
    if (result.ok) byId("submit-result").focus();
    else announce(result.reason);
  } catch (error) {
    announce(error.message);
  }
});

document.title = `${addresses.site.brand} · Community workshop sign-up`;
byId("brand").textContent = addresses.site.brand;
byId("coach-address").textContent = addresses.coach.url;
byId("ledger-preview").textContent = `Live coach, in this order: Peer Preflight first receives the coach's address and a random request ID. After you approve each step, the coach receives the form structure (section IDs ${SECTION_IDS.join(", ")} and field IDs ${FIELD_IDS.join(", ")}, with each field's type and whether it is required) and the pause: the field you stopped on, the time, and how many times you entered and left that field, with a random request ID. It never receives what you typed. If you added a model key, your model provider also receives the returned reasons, the page's agent instructions and its tool descriptions so it can explain them; that step has no approval window of its own.`;
byId("rules-copy").textContent = `Copy of the coach's published rules · version ${RULES_VERSION}.`;
renderInputMarkers();
renderLayout();
renderReview();
void AssistantMount.start();
