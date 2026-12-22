import { readFile } from "node:fs/promises";
import { StubDocument } from "./stub_document.mjs";
import { StubElement } from "./stub_element.mjs";
import { FIELD_IDS, SECTION_IDS } from "../form-shape.mjs";

export async function formDocument(url) {
  const html = await readFile(new URL("../index.html", import.meta.url), "utf8");
  const document = StubDocument.fromHtml(html, url);
  const element = id => document.getElementById(id);
  document.provide("[data-sample-for]", []);

  // The organizer's stand-in records values and attributes. Add just the DOM
  // operations the actual form uses to move and insert its visible rows.
  const append = StubElement.prototype.append;
  const removeFromParent = function () {
    const parent = this.parentElement;
    if (!parent) return;
    parent.children.splice(parent.children.indexOf(this), 1);
    this.parentElement = null;
  };
  StubElement.prototype.append = function (...nodes) {
    for (const node of nodes) {
      if (!(node instanceof StubElement)) continue;
      removeFromParent.call(node);
      node.parentElement = this;
    }
    append.call(this, ...nodes);
  };
  for (const [method, offset] of [["before", 0], ["after", 1]]) {
    StubElement.prototype[method] = function (...nodes) {
      const parent = this.parentElement;
      for (const node of nodes) {
        removeFromParent.call(node);
        node.parentElement = parent;
      }
      parent.children.splice(parent.children.indexOf(this) + offset, 0, ...nodes);
    };
  }
  StubElement.prototype.remove = function () {
    removeFromParent.call(this);
    this.removed = true;
  };
  StubElement.prototype.removeEventListener = function (name, handler) {
    this.handlers[name] = this.handlers[name].filter(listener => listener !== handler);
  };
  StubElement.prototype.scrollIntoView = function (options) { this.scrollOptions = options; };
  StubElement.prototype.closest = function (selector) {
    if (selector !== ".input-row") throw new Error(`Unknown test selector ${selector}`);
    return this.parentElement;
  };
  Object.defineProperty(StubElement.prototype, "firstElementChild", {
    get() { return this.children.find(node => node instanceof StubElement); },
  });

  for (const id of SECTION_IDS) {
    document.body.append(element(`${id}-panel`));
    element(`${id}-toggle`).setAttribute("aria-controls", `${id}-panel`);
    const heading = html.match(new RegExp(`id="${id}-heading">(.*?)</h2>`))[1];
    element(`${id}-heading`).textContent = heading.replace(/<[^>]+>/g, "");
  }
  const status = html.match(/<p\b[^>]*id="status-message"[^>]*>/)[0];
  element("status-message").setAttribute("role", status.match(/\brole="([^"]+)"/)[1]);
  element("companion-panel").append(element("companion-question"), element("pause-hint"),
    element("companion-example"), element("example-note"), element("moved-fields"), element("move-note"));
  element("original-fields").append(element("companion-fields"));
  for (const id of FIELD_IDS.filter(id => id !== "companion")) {
    const row = new StubElement("div");
    element(id).id = id;
    row.append(element(id));
    const parentId = {
      companion_name: "companion-fields", age_group: "companion-fields", attendee_name: "about-panel",
      course: "course-panel", accessibility_needs: "accessibility-panel", payment_method: "payment-panel",
    }[id];
    element(parentId).append(row);
  }

  const setTemplate = (id, selectors) => {
    element(id).content = { firstElementChild: { cloneNode() {
      const clone = new StubElement(id === "change-template" ? "aside" : "div");
      for (const [selector, tag] of Object.entries(selectors)) {
        if (!html.includes(selector.slice(1, -1))) throw new Error(`Template missing ${selector}`);
        const child = new StubElement(tag);
        child.hidden = selector === "[data-proposal]" || selector === '[data-action="stop"]';
        clone.provide(selector, [child]);
        clone.append(child);
      }
      clone.dataset = {};
      return clone;
    } } };
  };
  setTemplate("change-template", {
    "[data-proposal]": "p", "[data-decision]": "span", "[data-reason]": "p", "[data-source]": "p",
    "[data-preview]": "p", "[data-trigger]": "p",
    '[data-action="stop"]': "button", '[data-action="undo"]': "button",
    '[data-action="preview"]': "button", '[data-action="why"]': "button",
  });
  setTemplate("translation-template", {
    "[data-language]": "select", "[data-translate]": "button",
    "[data-translation-status]": "p", "[data-translation-result]": "p",
  });
  document.body.append(element("payment-note"));
  element("payment-note").dataset = {};
  element("status").classList = { add() {}, remove() {} };
  return document;
}
