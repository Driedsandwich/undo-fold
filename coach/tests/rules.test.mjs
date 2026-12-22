import assert from "node:assert/strict";
import test from "node:test";
import { ActionRegistry, validateData } from "../runtime/actions.js";
import { registerActions } from "../bridge/bridge-actions.js";
import { listOperations, OPERATION_SCHEMAS, planForPause } from "../rules.mjs";
import { describeForm } from "./form-fixture.mjs";
import { describeForm as publishedForm } from "../../site/form-shape.mjs";

const request = () => ({
  form: describeForm(), pause: { fieldId: "companion", elapsedMs: 8000, entries: 2, exits: 1 },
});

test("the sample shape fixture matches the form's published structural read", () => {
  assert.deepEqual(describeForm(), publishedForm());
});

test("the real bridge registers exactly two public read-only operations", () => {
  const registry = new ActionRegistry();
  const scope = { base: "https://coach.example/bridge", network: "sample_coach" };
  registerActions({ register: definition => registry.register(scope, definition) });
  assert.deepEqual([...registry.entries.values()].map(action => [action.name, action.effect, action.availability, action.callerOrigins]),
    [["list_operations", "read", "bridge", ["*"]], ["plan_for_pause", "read", "bridge", ["*"]]]);
});

test("value-like properties at every object level are rejected", () => {
  for (const inject of [
    args => { args.values = {}; },
    args => { args.form.values = []; },
    args => { args.form.sections[0].answer = "Test answer"; },
    args => { args.form.sections[0].fields[0].value = "Test answer"; },
    args => { args.form.sections[0].fields[0].default = "Test answer"; },
    args => { args.pause.enteredValue = "Test answer"; },
  ]) {
    const args = request();
    inject(args);
    assert.equal(planForPause(args).ok, false);
  }
});

test("every planned operation belongs to the four listed reversible typed operations", () => {
  const { operations } = listOperations();
  assert.deepEqual(operations.map(operation => operation.name),
    ["set_help", "offer_example", "collapse_section", "reorder_fields"]);
  const result = planForPause(request());
  assert.equal(result.ok, true);
  assert.deepEqual(result.operations.map(operation => operation.name), operations.map(operation => operation.name));
  for (const { name, args, rule, reason } of result.operations) {
    validateData(OPERATION_SCHEMAS[name], args);
    assert.ok(Number.isInteger(rule));
    assert.doesNotMatch(reason, /[<>\r\n]/);
  }
  assert.ok(operations.every(operation => operation.reversible));
  assert.deepEqual(planForPause(request()), result);
});

test("the pause threshold and non-companion fields select the applicable rules", () => {
  const args = request();
  args.pause.elapsedMs -= 1;
  assert.deepEqual(planForPause(args).operations, []);
  args.pause.elapsedMs += 1;
  args.pause.fieldId = "course";
  assert.deepEqual(planForPause(args).operations.map(operation => operation.name), ["set_help"]);
});

test("duplicate IDs, unknown fields and impossible visit counts are refused", () => {
  for (const inject of [
    args => { args.pause.fieldId = "unknown"; },
    args => { args.pause.exits = 3; },
    args => { args.form.sections[1].id = args.form.sections[0].id; },
    args => { args.form.sections[1].fields[0].id = args.form.sections[0].fields[0].id; },
  ]) {
    const args = request();
    inject(args);
    assert.equal(planForPause(args).ok, false);
  }
});
