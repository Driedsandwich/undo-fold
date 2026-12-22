import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { ActionRegistry } from "../runtime/actions.js";
import { AgentNetwork, validateNetwork } from "../runtime/kernel.js";
import { buildToolTable, dispatchToolCall, runAgent } from "../runtime/runner.js";
import { TraceBus } from "../runtime/trace.js";
import { ScriptedModel } from "./scripted_model.mjs";
import { formDocument } from "./form-dom.mjs";
import { AssistantMount } from "../site.js";
import { registerActions } from "../site-actions.js";
import { registerActions as registerBridge } from "../bridge/bridge-actions.js";
import { page } from "../page.mjs";
import { createState, reviewInputs, setInput } from "../model.mjs";
import { addresses } from "../addresses.mjs";

const manifest = JSON.parse(await readFile(new URL("../agent-manifest.json", import.meta.url), "utf8"));
const name = manifest.networks[0].name;
const resolved = JSON.parse(await readFile(new URL(`../${name}.network.json`, import.meta.url), "utf8"));
const base = addresses.site.base.replace(/\/$/, "");
const scope = { base, network: name };
const network = new AgentNetwork(resolved, name);
const actions = new ActionRegistry();
let holdWrite = false;
let applyWrite;
let scheduledWrites = 0;
function schedulePreview(callback) {
  scheduledWrites++;
  if (holdWrite) {
    applyWrite = callback;
    return () => { applyWrite = undefined; };
  }
  const task = setImmediate(callback);
  return () => clearImmediate(task);
}
registerActions({ register: definition => actions.register(scope, definition) }, page, { schedulePreview });
const realTimer = globalThis.setTimeout;
globalThis.setTimeout = (callback, ms, ...args) => {
  const timer = realTimer(callback, ms, ...args);
  if (ms === 6500 || ms === 4500) timer.unref();
  return timer;
};
globalThis.document = await formDocument(base + "/");
const createElement = document.createElement.bind(document);
let dialogsCreated = 0;
document.createElement = tag => {
  if (tag === "dialog") dialogsCreated++;
  return createElement(tag);
};
const byId = id => document.getElementById(id);
for (const id of ["about-toggle", "course-toggle", "companion-toggle", "accessibility-toggle", "payment-toggle",
  "adaptive-toggle", "adaptive-state", "companion-question"]) byId(id).dataset ??= {};
AssistantMount.start = async () => null;
await import("../app.js");
const fixtureName = "  Test applicant  ";
const engine = { actions, onActionConfirm: async () => false };
AssistantMount.bindReview(engine);

const context = model => ({
  network, manifest, actions, baseOrigin: base, displayOrigin: new URL(base).host,
  trace: new TraceBus(), isTop: true, frontMan: network.findFrontMan(), history: [], llm: model,
  confirmWebsiteActions: engine.onActionConfirm,
});
const invoke = async (action, args = {}, ctx = context()) => {
  const table = await buildToolTable(ctx, network.getAgentSpec(ctx.frontMan), [], null);
  return dispatchToolCall(ctx, table.toolByName.get(`website_${action}`), args, null, []);
};
const reset = () => page.update(setInput(setInput(createState(), "attendee_name", fixtureName),
  "accessibility_needs", "Test access request"));
const waitForDialog = async () => {
  await new Promise(resolve => setImmediate(resolve));
  const dialog = document.body.children.at(-1);
  assert.equal(dialog.tag, "dialog");
  assert.equal(dialog.open, true);
  return dialog;
};
const choice = (dialog, label) => {
  const button = dialog.children.find(element => element.tag === "button" && element.textContent === label);
  assert.ok(button, label);
  button.dispatch("click");
};

test("the generated network validates and every manifest action is registered with its intended effect", async () => {
  assert.deepEqual(validateNetwork(network).errors, []);
  assert.deepEqual(actions.catalog(scope).map(action => action.name).sort(), [...manifest.actions.agentTools].sort());
  assert.ok(actions.catalog(scope).every(action => action.availability === "local-only"));
  assert.equal(actions.catalog(scope).filter(action => action.effect === "write").length, 6);
  assert.equal(actions.catalog(scope).filter(action => action.effect === "irreversible").length, 1);
  const modelAgents = [...network.specMap.values()].filter(agent => !agent.toolbox);
  assert.ok(modelAgents.every(agent => agent.instructions.length <= 5000));
  const guide = network.getAgentSpec("guide");
  const table = await buildToolTable(context(), guide, [], null);
  assert.deepEqual([...table.toolByName.keys()].filter(tool => tool.startsWith("website_")).sort(),
    manifest.actions.agentTools.map(action => `website_${action}`).sort());
  const specialist = await buildToolTable(context(), network.getAgentSpec("explain_change"), [], null);
  assert.equal([...specialist.toolByName.keys()].some(tool => tool.startsWith("website_")), false);
  const withoutConfirm = await buildToolTable({ ...context(), confirmWebsiteActions: undefined }, guide, [], null);
  assert.equal(withoutConfirm.toolByName.has("website_preview_confirmation"), false);
});

test("the real runner reads form state and delegates the reason with a scripted model", async () => {
  reset();
  const state = structuredClone(page.state);
  const dom = document.snapshot();
  const model = new ScriptedModel([
    { tool: "website_review_inputs" },
    { tool: "explain_change", arguments: { request: "Explain the visible reason." } },
    { text: "The browser can explain a form change." }, { text: "See the note beside the field." },
  ]);
  const ctx = context(model);
  await runAgent(ctx, ctx.frontMan, "What can I review?", null, []);
  const [receipt] = model.toolResults(1);
  assert.equal(receipt.status, "succeeded");
  assert.equal(receipt.result.sections.length, 5);
  assert.doesNotMatch(JSON.stringify(receipt), /Test applicant|Test access request/);
  assert.deepEqual(page.state, state);
  assert.deepEqual(document.snapshot(), dom);
});

test("remote callers only receive the public describe_form action", async () => {
  const remote = new ActionRegistry();
  registerBridge({ register: action => remote.register(scope, action) });
  const [entry] = remote.entries.values();
  assert.deepEqual(entry.callerOrigins, ["*"]);
  assert.equal(entry.availability, "bridge");
  const ctx = { ...context(), isTop: false, actions: remote };
  const table = await buildToolTable(ctx, network.getAgentSpec("guide"), [], null);
  assert.deepEqual([...table.toolByName.keys()].filter(tool => tool.startsWith("website_")), ["website_describe_form"]);
  const before = document.snapshot();
  const result = (await invoke("describe_form", {}, ctx)).result;
  assert.equal(result.sections.flatMap(section => section.fields).length, 7);
  assert.deepEqual(document.snapshot(), before);
});

const writes = [
  ["set_help", { fieldId: "companion" }, "help-companion", "companion-panel", { fieldId: "missing" }],
  ["offer_example", { fieldId: "companion" }, "example", "companion-example", { fieldId: "course" }],
  ["collapse_section", { sectionId: "payment" }, "payment", "payment-panel", { sectionId: "missing" }],
  ["reorder_fields", { sectionId: "companion", fieldIds: ["companion", "age_group", "companion_name"] },
    "move", "moved-fields", { sectionId: "companion", fieldIds: ["companion", "companion_name", "companion_name"] }],
];

const changeNote = key => document.body.querySelectorAll("aside").find(note => note.dataset.change === key);
const pendingNotes = () => document.body.querySelectorAll("aside").filter(note => note.getAttribute("data-pending") !== null);

function formSnapshot() {
  const { "status-message": announcement, ...form } = document.snapshot();
  return form;
}

async function applyInChat(action, args) {
  const model = new ScriptedModel([
    { tool: `website_${action}`, arguments: args }, { text: "See the change on the form." },
  ]);
  const ctx = context(model);
  const before = dialogsCreated;
  const turn = runAgent(ctx, ctx.frontMan, "Make this change on the form.", null, []);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(dialogsCreated, before);
  await turn;
  assert.equal(dialogsCreated, before);
  const [receipt] = model.toolResults(1);
  assert.equal(receipt.status, "succeeded");
  return receipt.result;
}

async function withPendingWrite(start, check) {
  holdWrite = true;
  const result = start();
  try {
    await new Promise(resolve => setImmediate(resolve));
    assert.ok(applyWrite);
    assert.equal(pendingNotes().length, 1);
    const [note] = pendingNotes();
    await check(note, result);
  } finally {
    applyWrite?.();
    holdWrite = false;
    await result;
  }
}

const previews = [
  "Bringing a companion?", "Bringing a companion?", "Payment", "Companion fields",
];
const previewValues = [
  "explanation from hidden to shown", "example from hidden to shown", "section from open to folded",
  "from Companion name, Age group (below Payment) to Age group, Companion name (beneath the question)",
];
for (const [index, [action, args, key, elementId]] of writes.entries()) {
  test(`${action} previews its destination and values before replacing the same note with Undo`, async () => {
    reset();
    const before = formSnapshot();
    const state = page.state;
    await withPendingWrite(() => invoke(action, args), async (note, result) => {
      assert.equal(note.dataset.change, key);
      assert.equal(note.hidden, false);
      assert.equal(note.querySelector('[data-action="stop"]').hidden, false);
      const proposal = note.querySelector("[data-proposal]");
      assert.equal(proposal.hidden, false);
      assert.ok(proposal.textContent.includes(previews[index]));
      assert.ok(proposal.textContent.includes(previewValues[index]));
      assert.equal(byId("status-message").textContent, `${proposal.textContent} Select Stop to cancel.`);
      assert.equal(byId("status-message").getAttribute("role"), "status");
      assert.equal(note.scrollOptions.behavior, "instant");
      assert.equal(page.state, state);
      if (action === "set_help") {
        const help = byId(elementId).querySelectorAll("div").find(element => element.id === "field-help-companion");
        assert.equal(help.hidden, true);
      } else {
        assert.deepEqual(formSnapshot()[elementId], before[elementId]);
      }
      applyWrite();
      assert.equal((await result).result.id, key);
      assert.equal(changeNote(key), note);
      assert.equal(pendingNotes().length, 0);
      assert.equal(proposal.hidden, true);
      assert.equal(note.querySelector('[data-action="stop"]').hidden, true);
      assert.equal(note.querySelector("[data-source]").textContent, "Changed by the assistant.");
      note.querySelector('[data-action="undo"]').dispatch("click");
      assert.deepEqual(page.state, state);
      assert.deepEqual(formSnapshot(), before);
    });
  });
}

test("Stop on a preview beside a folded section tells the assistant the visitor stopped it", async () => {
  reset();
  const before = formSnapshot();
  const state = page.state;
  const model = new ScriptedModel([
    { tool: "website_set_help", arguments: { fieldId: "attendee_name" } }, { text: "The form stayed as it was." },
  ]);
  const ctx = context(model);
  await withPendingWrite(() => runAgent(ctx, ctx.frontMan, "Open the name help.", null, []), async (note, result) => {
    assert.equal(byId("about-panel").contains(note), false);
    assert.equal(note.parentElement.hidden, false);
    const callback = applyWrite;
    note.querySelector('[data-action="stop"]').dispatch("click");
    await result;
    callback();
    const [receipt] = model.toolResults(1);
    assert.deepEqual(receipt.result, { ok: false, reason: "The visitor stopped the change." });
    assert.equal(page.state, state);
    assert.equal(pendingNotes().length, 0);
    assert.deepEqual(formSnapshot(), before);
  });
});

test("schema and form refusals leave the form alone without scheduling a preview", async () => {
  reset();
  const before = document.snapshot();
  const state = page.state;
  const scheduled = scheduledWrites;
  for (const [action, , , , bad] of writes) {
    if (action === "reorder_fields") assert.equal((await invoke(action, bad)).result.ok, false);
    else await assert.rejects(invoke(action, bad), /Invalid/);
    assert.equal(pendingNotes().length, 0);
  }
  assert.equal((await invoke("collapse_section", { sectionId: "about" })).result.changed, false);
  assert.equal(scheduledWrites, scheduled);
  assert.equal(page.state, state);
  assert.deepEqual(document.snapshot(), before);
});

test("editing an input during a preview refuses the stale change", async () => {
  reset();
  const version = page.state.version;
  await withPendingWrite(() => invoke("collapse_section", { sectionId: "payment" }), async (note, result) => {
    const input = byId("attendee_name");
    input.value = "Edited test entry";
    byId("signup").dispatch("input", { target: input });
    assert.equal(page.state.version, version + 1);
    assert.deepEqual((await result).result, { ok: false, reason: "The form changed before the assistant could apply this change." });
    assert.equal(note.parentElement, null);
    assert.equal(byId("payment-panel").hidden, false);
    assert.equal(pendingNotes().length, 0);
  });
});

test("a visitor can fold and reopen Payment without an assistant preview", () => {
  reset();
  const scheduled = scheduledWrites;
  for (const hidden of [true, false]) {
    byId("payment-toggle").dispatch("click");
    assert.equal(byId("payment-panel").hidden, hidden);
    assert.equal(pendingNotes().length, 0);
  }
  assert.equal(scheduledWrites, scheduled);
});

for (const [action, args, key, elementId, bad] of writes) {
  test(`${action} runs from chat without a dialog, marks the change, refuses bad arguments and supports one-click Undo`, async () => {
    reset();
    const before = formSnapshot();
    const state = page.state;
    const focus = byId("attendee_name");
    document.activeElement = focus;
    assert.equal((await applyInChat(action, args)).id, key);
    const note = changeNote(key);
    assert.equal(note.querySelector("[data-source]").textContent, "Changed by the assistant.");
    assert.equal(note.hidden, false);
    assert.notDeepEqual(formSnapshot()[elementId], before[elementId]);
    assert.deepEqual(page.state.inputs, state.inputs);
    assert.equal(document.activeElement, focus);
    const changed = document.snapshot();
    const current = page.state;
    if (action === "reorder_fields") assert.equal((await invoke(action, bad)).result.ok, false);
    else await assert.rejects(invoke(action, bad), /Invalid/);
    assert.deepEqual(document.snapshot(), changed);
    assert.equal(page.state, current);
    const dialogs = dialogsCreated;
    note.querySelector('[data-action="undo"]').dispatch("click");
    assert.equal(dialogsCreated, dialogs);
    assert.equal(changeNote(key), undefined);
    assert.deepEqual(page.state, state);
    assert.deepEqual(formSnapshot(), before);
    assert.equal(byId("status-message").textContent, "Change undone.");
  });
}

test("assistant help and Undo stay visible when the target section is folded", async () => {
  reset();
  const state = page.state;
  const before = formSnapshot();
  assert.equal(byId("about-panel").hidden, true);
  assert.equal((await applyInChat("set_help", { fieldId: "attendee_name" })).id, "help-attendee_name");
  const note = changeNote("help-attendee_name");
  assert.equal(note.querySelector("[data-source]").textContent, "Changed by the assistant.");
  const visibleHelp = note.parentElement.parentElement;
  assert.equal(visibleHelp.hidden, false);
  assert.equal(visibleHelp.children[0].hidden, false);
  assert.equal(byId("about-panel").contains(visibleHelp), false);
  assert.equal(byId("about-panel").hidden, true);
  note.querySelector('[data-action="undo"]').dispatch("click");
  assert.equal(visibleHelp.hidden, true);
  assert.deepEqual(page.state, state);
  assert.deepEqual(formSnapshot(), before);
});

test("example and reorder changes offer Undo outside a folded Companion section", async () => {
  reset();
  byId("companion-toggle").dispatch("click");
  const state = page.state;
  const before = formSnapshot();
  for (const [action, args, key] of [writes[1], writes[3]]) {
    assert.equal((await applyInChat(action, args)).id, key);
    const note = changeNote(key);
    const visibleNote = note.parentElement.parentElement;
    assert.equal(visibleNote.hidden, false);
    assert.equal(byId("companion-panel").contains(visibleNote), false);
    assert.equal(note.querySelector("[data-source]").textContent, "Changed by the assistant.");
    note.querySelector('[data-action="undo"]').dispatch("click");
    assert.equal(visibleNote.hidden, true);
    assert.deepEqual(page.state, state);
    assert.deepEqual(formSnapshot(), before);
  }
});

test("Undo restores a previous adaptation and its manual section override", async () => {
  reset();
  const args = { sectionId: "payment" };
  const provenance = { origin: "Test rules", reason: "Fold the optional section.", rule: 3, version: "1" };
  page.apply("collapse_section", args, provenance);
  byId("payment-toggle").dispatch("click");
  const state = page.state;
  const before = formSnapshot();
  assert.equal(byId("payment-panel").hidden, false);
  await applyInChat("collapse_section", args);
  assert.equal(byId("payment-panel").hidden, true);
  const note = changeNote("payment");
  assert.equal(note.querySelector("[data-source]").textContent, "Changed by the assistant.");
  assert.equal((await applyInChat("collapse_section", args)).changed, false);
  note.querySelector('[data-action="undo"]').dispatch("click");
  assert.deepEqual(page.state, state);
  assert.deepEqual(formSnapshot(), before);
});

function StubSummary(element) {
  return { text: element.textContent, children: element.children.map(child =>
    typeof child === "string" ? child : StubSummary(child)) };
}

test("show_original previews and restores the visible change, and refuses an absent change", async () => {
  reset();
  page.apply("offer_example", { fieldId: "companion" });
  const adapted = document.snapshot();
  for (const hidden of [true, false]) {
    const preview = invoke("show_original", { changeId: "example" });
    choice(await waitForDialog(), "Apply changes");
    assert.equal((await preview).result.ok, true);
    assert.equal(byId("companion-example").hidden, hidden);
  }
  assert.deepEqual(document.snapshot(), adapted);
  for (const name of ["undo_change", "show_original"]) {
    const missing = invoke(name, { changeId: "payment" });
    choice(await waitForDialog(), "Apply changes");
    assert.equal((await missing).result.ok, false);
    assert.deepEqual(document.snapshot(), adapted);
  }
  const undoing = invoke("undo_change", { changeId: "example" });
  choice(await waitForDialog(), "Apply changes");
  assert.equal((await undoing).result.ok, true);
  assert.equal(byId("companion-example").hidden, true);
});

test("the actual demo and Adaptive help switch restore the layout without recording a peer request", () => {
  reset();
  const before = page.read().layout;
  const priorTimer = globalThis.setTimeout;
  globalThis.setTimeout = (...args) => priorTimer(...args).unref();
  try {
    byId("try-pause").dispatch("click");
    assert.equal(Object.keys(page.state.changes).length, 4);
    assert.equal(byId("ledger-empty").hidden, false);
    assert.equal(byId("pause-hint").hidden, true);
    byId("live-coach").dispatch("change");
    assert.equal(byId("pause-hint").hidden, false);
    assert.equal(byId("ledger-empty").hidden, false);
    byId("adaptive-toggle").dispatch("click");
    assert.deepEqual(page.read().layout, before);
    byId("try-pause").dispatch("click");
    assert.deepEqual(page.read().layout, before);
    assert.equal(byId("pause-hint").hidden, true);
  } finally {
    globalThis.setTimeout = priorTimer;
  }
});

test("submit refuses missing review, stale versions, missing fields and duplicate sample confirmation", async () => {
  reset();
  const version = page.state.version;
  for (const args of [{ expectedVersion: version - 1 }, { expectedVersion: version + 1 }, { expectedVersion: version }]) {
    const before = document.snapshot();
    assert.equal(page.submit(args).ok, false);
    await assert.rejects(invoke("preview_confirmation", args), /Review|review/);
    assert.deepEqual(document.snapshot(), before);
  }
  page.update(reviewInputs(setInput(page.state, "attendee_name", " ")));
  await assert.rejects(invoke("preview_confirmation", { expectedVersion: page.state.version }), /required/);
  assert.equal(byId("submit-button").disabled, true);
  reset();
  page.update(reviewInputs(page.state));
  const args = { expectedVersion: page.state.version };
  assert.equal(page.submit(args).ok, true);
  await assert.rejects(invoke("preview_confirmation", args), /already shown/);
});

test("submit asks in its own dialog, Escape declines and confirmation agrees with the page button without sending", async () => {
  reset();
  page.update(reviewInputs(page.state));
  const args = { expectedVersion: page.state.version };
  const state = page.state;
  const before = document.snapshot();
  const originalFetch = globalThis.fetch;
  const originalTimer = globalThis.setTimeout;
  let requests = 0;
  globalThis.fetch = () => {
    requests++;
    throw new Error("Sample submission attempted a network request.");
  };
  globalThis.setTimeout = (...input) => originalTimer(...input).unref();
  try {
    const declining = invoke("preview_confirmation", args);
    (await waitForDialog()).pressEscape();
    assert.equal((await declining).status, "cancelled");
    assert.equal(page.state, state);
    assert.deepEqual(document.snapshot(), before);
    assert.equal(requests, 0);

    const approved = invoke("preview_confirmation", args);
    const dialog = await waitForDialog();
    assert.match(JSON.stringify(StubSummary(dialog)), /Nothing is submitted or sent/);
    assert.match(JSON.stringify(StubSummary(dialog)), /expectedVersion/);
    assert.doesNotMatch(JSON.stringify(StubSummary(dialog)), /Test applicant/);
    choice(dialog, "Preview confirmation");
    assert.equal((await approved).result.message, "Nothing was submitted. This page does not send the form anywhere.");
    const approvedState = page.state;
    const approvedDom = document.snapshot();
    reset();
    page.update(reviewInputs(page.state));
    byId("submit-button").dispatch("click");
    choice(await waitForDialog(), "Preview confirmation");
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(page.state, approvedState);
    assert.deepEqual(document.snapshot(), approvedDom);
    assert.equal(requests, 0);
  } finally {
    globalThis.fetch = originalFetch;
    globalThis.setTimeout = originalTimer;
  }
});

test("editing after a submit dialog is opened invalidates the reviewed version", async () => {
  reset();
  page.update(reviewInputs(page.state));
  const approved = invoke("preview_confirmation", { expectedVersion: page.state.version });
  const dialog = await waitForDialog();
  page.update(setInput(page.state, "attendee_name", "Edited test entry"));
  choice(dialog, "Preview confirmation");
  const receipt = await approved;
  assert.equal(receipt.result.ok, false);
  assert.equal(page.state.submitted, false);
});
