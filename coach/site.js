import { RULES_VERSION } from "./rules.mjs";
import { addresses } from "./addresses.mjs";

document.title = addresses.coach.brand;
document.getElementById("brand").textContent = addresses.coach.brand;
document.getElementById("network").textContent = addresses.coach.url;
document.getElementById("version").textContent = RULES_VERSION;
const status = document.getElementById("assistant-status");
try {
  const { boot } = await import("./runtime/index.js");
  const base = new URL("./", import.meta.url);
  await boot("#agent-app", { originUrl: base.href, sandboxWorkerUrl: new URL("runtime/sandbox-worker.js", base).href });
  status.textContent = "Choose a model and add your key in AI model settings to ask about the rules.";
} catch {
  status.textContent = "The assistant could not load. The public rules and bridge are available separately.";
}
