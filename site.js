import { page } from "./page.mjs";
import { inlineReviewActions } from "./site-actions.js";

export const DIALOGS = {
  preview_confirmation: {
    title: "Preview the confirmation?",
    sentence: "This shows a confirmation on this page. Nothing is submitted or sent.",
    confirm: "Preview confirmation",
    decline: "Keep reviewing",
  },
};

export class AssistantMount {
  static engine = null;

  static async start() {
    const status = document.getElementById("assistant-status");
    const siteBase = new URL("./", import.meta.url).href;
    try {
      const { boot } = await import("./runtime/index.js");
      const { engine } = await boot("#agent-app", {
        originUrl: siteBase, sandboxWorkerUrl: new URL("runtime/sandbox-worker.js", siteBase).href,
      });
      AssistantMount.engine = engine;
      AssistantMount.bindReview(engine);
      const first = document.querySelector("#ns-msgs .ns-msg.bot");
      if (first && engine.byokKey && engine.byokKey !== "demo") {
        first.textContent = "I can explain form changes and help you use the form controls.";
      }
      status.textContent = engine.byokKey && engine.byokKey !== "demo"
        ? "The assistant is ready."
        : "To use chat, choose a model and add your key in AI model settings. Use a model that can call tools: gpt-5.5 worked here. OpenAI refuses gpt-6-luna and gpt-5.6-luna at their default settings.";
      return engine;
    } catch {
      status.textContent = "The assistant could not load. Reload the page to try again. The form and its fixed rules still work.";
      return null;
    }
  }

  static bindReview(engine) {
    const defaultReview = engine.onActionConfirm;
    engine.onActionConfirm = items => AssistantMount.review(items, defaultReview);
    // Keep the page review for writes outside the four reversible help actions.
    const execute = engine.actions.execute.bind(engine.actions);
    engine.actions.execute = (plan, confirm, invocationId) => execute(plan,
      plan.some(({ entry }) => entry.effect === "write" && !inlineReviewActions.includes(entry.name))
        ? items => AssistantMount.review(items, defaultReview)
        : confirm,
      invocationId);
  }

  static content(item, formPage = page) {
    const check = formPage.checkSubmit(item.arguments);
    if (!check.ok) return { refusal: check.reason };
    const reviewed = formPage.read();
    return {
      ...DIALOGS.preview_confirmation,
      details: { Destination: item.origin, "Reviewed version": reviewed.version, Submission: "Preview only, nothing is sent" },
      exact: `${item.action} on ${item.origin} (${item.effect})\n${JSON.stringify(item.arguments, null, 2)}`,
    };
  }

  static async review(items, fallback = async () => false, formPage = page) {
    const origin = new URL(document.URL).origin;
    const own = items.every(item => item.origin === origin);
    if (own && items.some(item => item.action === "preview_confirmation")) {
      if (items.length !== 1) throw new Error("The confirmation preview needs its own dialog.");
      const content = AssistantMount.content(items[0], formPage);
      if (content.refusal) throw new Error(content.refusal);
      return askDialog(content);
    }
    if (!own || !items.some(item => item.effect === "write")) return fallback(items);
    return askDialog({
      title: "Apply these form changes?",
      sentence: "Review the proposed changes to this page.",
      details: Object.fromEntries(items.map((item, index) => [
        `${index + 1}. ${item.action.replaceAll("_", " ")}`,
        `${item.origin} · ${JSON.stringify(item.arguments)}`,
      ])),
      confirm: "Apply changes", decline: "Keep current form",
    });
  }
}

export function askDialog(content) {
  const { signal } = content;
  if (signal?.aborted) return Promise.resolve(false);
  return new Promise(resolve => {
    const dialog = document.createElement("dialog");
    dialog.className = "assistant-review";
    dialog.setAttribute("aria-label", content.title);
    const heading = document.createElement("h2");
    heading.textContent = content.title;
    heading.tabIndex = -1;
    heading.autofocus = true;
    const sentence = document.createElement("p");
    sentence.textContent = content.sentence;
    const details = document.createElement("dl");
    for (const [label, value] of Object.entries(content.details ?? {})) {
      const term = document.createElement("dt");
      term.textContent = label;
      const description = document.createElement("dd");
      description.textContent = String(value);
      details.append(term, description);
    }
    dialog.append(heading, sentence, details);
    if (content.exact) {
      const exact = document.createElement("details");
      const label = document.createElement("summary");
      label.textContent = "Technical details";
      const pre = document.createElement("pre");
      pre.textContent = content.exact;
      exact.append(label, pre);
      dialog.append(exact);
    }
    const confirm = document.createElement("button");
    confirm.type = "button";
    confirm.className = "button button-primary";
    confirm.textContent = content.confirm;
    confirm.addEventListener("click", () => dialog.close("confirm"));
    const decline = document.createElement("button");
    decline.type = "button";
    decline.className = "button assistant-decline";
    decline.textContent = content.decline;
    decline.addEventListener("click", () => dialog.close("decline"));
    const stop = () => dialog.close("decline");
    dialog.addEventListener("close", () => {
      signal?.removeEventListener("abort", stop);
      dialog.remove();
      resolve(dialog.returnValue === "confirm");
    }, { once: true });
    dialog.append(confirm, decline);
    document.body.append(dialog);
    signal?.addEventListener("abort", stop, { once: true });
    dialog.showModal();
  });
}
