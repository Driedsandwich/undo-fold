import { ActionBridgeClient, sameOriginAsset } from "./runtime/action-transport.js";
import { validateData } from "./runtime/actions.js";
import { addresses } from "./addresses.mjs";
import { OPERATION_SCHEMAS, object, id } from "./coach-rules.mjs";
import { HELP } from "./help.mjs";
import { describeForm } from "./form-shape.mjs";

export const LIVE_LIMIT_MS = 20_000;

export function networkLocation(networkUrl) {
  const url = new URL(networkUrl);
  const name = url.pathname.split("/").at(-1);
  const loopback = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  if ((url.protocol !== "https:" && !(url.protocol === "http:" && loopback))
      || !name || url.search || url.hash || url.username || url.password) {
    throw new Error("A permitted, exact network URL is required.");
  }
  return { name, base: new URL("./", url).href, origin: url.origin };
}

export async function publicFile(url, signal, fetcher = fetch) {
  const response = await fetcher(url, { signal, credentials: "omit", redirect: "error", cache: "no-store" });
  if (!response.ok) throw new Error(`Could not read a public peer file (HTTP ${response.status}).`);
  const content = await response.text();
  if (content.length > 400_000) throw new Error("The public peer file exceeds the size limit.");
  return content;
}

export async function loadPublishedPeer(networkUrl, signal, fetcher = fetch) {
  const location = networkLocation(networkUrl);
  const manifest = JSON.parse(await publicFile(new URL("agent-manifest.json", location.base).href, signal, fetcher));
  const matches = manifest.networks?.filter(entry => entry?.name === location.name);
  if (matches?.length !== 1) throw new Error("The exact network name was not published.");
  return { ...location, manifest, entry: matches[0] };
}

export async function bridgeRead(networkUrl, name, args, { signal, onSend, onContact } = {}) {
  onContact?.();
  const { base, manifest } = await loadPublishedPeer(networkUrl, signal);
  if (manifest.actions?.version !== 1 || typeof manifest.actions.bridge !== "string") {
    throw new Error("The peer did not publish an action bridge.");
  }
  const client = new ActionBridgeClient(sameOriginAsset(base, manifest.actions.bridge), manifest.brand);
  const stop = () => client.dispose();
  signal?.addEventListener("abort", stop, { once: true });
  try {
    signal?.throwIfAborted();
    await client.connect();
    const reads = (await client.request("catalog")).filter(action => action.name === name);
    if (reads.length !== 1 || reads[0].effect !== "read" || reads[0].availability !== "bridge") {
      throw new Error("The requested public bridge read is unavailable.");
    }
    signal?.throwIfAborted();
    const response = client.request("execute", { name, args, requestId: crypto.randomUUID() });
    onSend?.();
    return await response;
  } finally {
    signal?.removeEventListener("abort", stop);
    client.dispose();
  }
}

export function checkVerdict(result, url) {
  const verdict = ["Pass", "Caution", "Block"].includes(result?.verdict) ? result.verdict : "Unavailable";
  return {
    url,
    verdict,
    fingerprint: typeof result?.fingerprint === "string" ? result.fingerprint.slice(0, 16) : "",
    allowed: result?.ok === true && result.peer?.url === url && ["Pass", "Caution"].includes(verdict),
  };
}

export function validatePlan(result) {
  validateData(object({
    ok: { type: "boolean", enum: [true] }, version: { type: "string", minLength: 1, maxLength: 30 },
    operations: { type: "array", maxItems: 4, items: object({
      name: { type: "string", enum: Object.keys(OPERATION_SCHEMAS) },
      args: { type: "object", properties: {
        fieldId: id, sectionId: id, fieldIds: OPERATION_SCHEMAS.reorder_fields.properties.fieldIds,
      }, additionalProperties: false },
      reason: { type: "string", minLength: 1, maxLength: 220 },
      rule: { type: "integer", minimum: 1, maximum: 9999 },
    }) },
  }), result);
  const names = new Set();
  for (const { name, args, reason } of result.operations) {
    validateData(OPERATION_SCHEMAS[name], args);
    if (names.has(name) || /[<>\r\n]/.test(reason)) throw new Error("The coach sent an invalid operation.");
    names.add(name);
  }
  return result;
}

export function pausePayload(signal, form = describeForm()) {
  const { fieldId, elapsedMs, entries, exits } = signal;
  return { form, pause: { fieldId, elapsedMs, entries, exits } };
}

// These are language names the page can request. The peer's availability is unknown.
const displayLanguage = new Intl.DisplayNames(["en"], { type: "language" });
export const requestLanguages = Object.freeze(
  ["ar", "zh", "fr", "de", "hi", "ja", "ko", "pt", "es"].map(code => displayLanguage.of(code)).sort(),
);

export function translationPayload(fieldId, language) {
  const text = Object.hasOwn(HELP, fieldId) ? HELP[fieldId] : null;
  const choice = typeof language === "string" ? language.trim() : "";
  if (!text || !requestLanguages.includes(choice)) {
    throw new Error("Choose a language to translate the explanation.");
  }
  return { text, language: choice };
}

export function createPeerCalls({ consent, record, showCheck, read = bridgeRead, translate, peers = addresses }) {
  // The ledger gets a line as soon as an approved call first touches a peer's site,
  // and another if the call stops before its request was sent.
  function tracked(peer, contactText, stopText, onSend) {
    const state = { contacted: false, sent: false };
    return {
      onContact: () => { state.contacted = true; record(peer, "Contact", contactText); },
      onSend: () => { state.sent = true; onSend(); },
      stopped: error => {
        if (state.contacted && !state.sent) record(peer, "Stopped", `${stopText}: ${error?.message ?? "unknown error"}`);
      },
    };
  }

  async function guarded(role, details, call, signal) {
    const destination = peers[role];
    networkLocation(destination.url);
    const target = { url: destination.url };
    const approved = await consent({
      destination: peers.preflight, title: "Check the peer network?",
      sentence: "Peer Preflight will inspect the destination's public files. It receives this network URL and a random request ID.", details: target, signal,
    });
    if (!approved) {
      showCheck({ ...checkVerdict(null, destination.url), verdict: "Declined" });
      throw new Error("Peer check declined. The requested call was skipped.");
    }
    let check;
    const hooks = tracked(peers.preflight, "approved; reading its published files and opening its bridge",
      "stopped before the check request was sent", () => record(peers.preflight, "Network URL", target.url));
    try {
      signal?.throwIfAborted();
      check = checkVerdict(await read(peers.preflight.url, "check_peer", target, {
        signal: AbortSignal.any([AbortSignal.timeout(LIVE_LIMIT_MS), ...(signal ? [signal] : [])]),
        onSend: hooks.onSend, onContact: hooks.onContact,
      }), destination.url);
    } catch (error) {
      hooks.stopped(error);
      showCheck(checkVerdict(null, destination.url));
      throw new Error("Peer check unavailable. The requested call was skipped.");
    }
    showCheck(check);
    if (!check.allowed) throw new Error("Peer check did not authorize this exact network.");
    const proceed = await consent({ destination, ...details, signal });
    if (!proceed) throw new Error("Peer call declined.");
    signal?.throwIfAborted();
    const callSignal = AbortSignal.any([AbortSignal.timeout(LIVE_LIMIT_MS), ...(signal ? [signal] : [])]);
    return call(destination, callSignal);
  }

  return {
    coach(signal, abort, explain = false, form) {
      const payload = pausePayload(signal, form);
      const ids = payload.form.sections.flatMap(section => section.fields.map(field => field.id));
      const pause = `${signal.fieldId} · ${signal.elapsedMs} ms · ${signal.entries} entries · ${signal.exits} exits`;
      const sections = payload.form.sections.map(section => section.id).join(", ");
      const types = payload.form.sections.flatMap(section => section.fields)
        .map(field => `${field.id} (${field.type}, ${field.required ? "required" : "optional"})`).join(", ");
      return guarded("coach", {
        title: "Request a form help plan?",
        sentence: "The coach receives the public form structure and this pause. "
          + (explain ? "Your model may explain the returned reasons using your key; your model provider then receives them with the page's agent instructions and tool descriptions." : "The plan itself uses fixed rules."),
        details: { Sections: sections, "Field IDs": ids.join(", "), "Field types and required": types, Pause: pause, "Entered values": "0" },
        request: payload,
      }, async (peer, callSignal) => {
        const hooks = tracked(peer, "approved; reading its published files and opening its bridge",
          "stopped before the plan request was sent",
          () => record(peer, "Public form structure and pause", `${sections} · ${types} · ${pause}`));
        try {
          const result = await read(peer.url, "plan_for_pause", payload, {
            signal: callSignal, onSend: hooks.onSend, onContact: hooks.onContact,
          });
          return validatePlan(result);
        } catch (error) {
          hooks.stopped(error);
          throw error;
        }
      }, abort);
    },

    lingo(fieldId, language, abort) {
      const payload = translationPayload(fieldId, language);
      return guarded("lingo", {
        title: "Translate this field explanation?",
        sentence: "This page fetches the translation network's public files and runs its steps in this browser on your selected model. Your model provider receives the explanation, the language name and the network's public instructions.",
        details: { Explanation: payload.text, Language: payload.language, "Entered values": "0" },
        request: payload,
      }, async (peer, signal) => {
        const steps = { ...peer, brand: `${peer.brand} steps, fetched and run in this browser` };
        const hooks = tracked(steps, "approved; reading its public network files",
          "stopped before anything was sent to your model provider",
          () => record(steps, "Your model provider receives", `${payload.text} · ${payload.language} · the network's public instructions`));
        try {
          return await translate(peer.url, payload, signal, hooks.onSend, undefined, hooks.onContact);
        } catch (error) {
          hooks.stopped(error);
          throw error;
        }
      }, abort);
    },
  };
}
