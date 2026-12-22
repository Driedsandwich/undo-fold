import { validateData } from "./runtime/actions.js";
import { applyChange } from "./model.mjs";
import { registerActions } from "./site-actions.js";
import { validatePlan } from "./peers.mjs";

// Validate the full proposal against this page's rules before any operation runs.
export function preparePlan(page, plan, pausedField, source) {
  validatePlan(plan);
  const calls = [];
  let proposed = page.state;
  for (const { name, args, reason, rule } of plan.operations) {
    if (args.fieldId && args.fieldId !== pausedField) throw new Error("The plan targets a different field.");
    const provenance = { reason, rule, version: plan.version, ...source };
    const catalog = new Map();
    registerActions({ register: action => catalog.set(action.name, action) }, page, { provenance });
    const action = catalog.get(name);
    validateData(action.inputSchema, args);
    const preview = applyChange(proposed, name, args, provenance);
    if (!preview.ok) throw new Error(preview.reason);
    if (preview.changed) {
      calls.push(() => action.execute(args));
      proposed = preview.state;
    }
  }
  return calls;
}
