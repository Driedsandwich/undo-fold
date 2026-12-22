import { Engine } from "./runtime/engine.js";
import { AgentNetwork, validateNetwork } from "./runtime/kernel.js";
import { parseHocon } from "./runtime/hocon.js";
import { runAgent } from "./runtime/runner.js";
import { loadPublishedPeer, networkLocation, publicFile } from "./peers.mjs";

export function hasKey(engine) {
  return Boolean(engine?.byokKey && engine.byokKey !== "demo" && engine.top?.llm?.apiKey && !engine.top.llm.mock);
}

function activeModel(engine, signal) {
  const { llm } = engine.top;
  return {
    baseUrl: llm.baseUrl,
    mock: llm.mock,
    publisherFunded: llm.publisherFunded,
    chat: args => llm.chat({ ...args, signal }),
  };
}

function safeAnswer(result) {
  const text = result?.text?.trim();
  if (!text || text.length > 1800 || /^(Error from|Skipped|The user declined)/i.test(text)) {
    throw new Error("The network did not return usable text.");
  }
  return text;
}

export async function explainPause(engine, plan, signal) {
  if (!hasKey(engine) || !plan.operations.length) return "";
  const source = engine.top.network;
  const config = { ...source.config };
  delete config.cruse;
  const session = new Engine({ byokKey: engine.byokKey, modelOverride: engine.modelOverride, trace: engine.trace });
  session.top = {
    base: engine.top.base, network: new AgentNetwork(config, source.name),
    manifest: { peer_policy: { mode: "closed" } }, llm: activeModel(engine, signal),
  };
  const reasons = plan.operations.map(({ reason, rule }) => ({ reason, rule }));
  const result = await session.runTurn(
    "Browser pause event. Explain the changes using only these deterministic reasons: " + JSON.stringify(reasons),
  );
  signal.throwIfAborted();
  return safeAnswer(result);
}

// Resolve and run the named declarative network in the caller's runtime. Keep
// the capability context empty of page actions, browser credentials and private data.
export async function runTranslation(engine, url, payload, signal, onSend, fetcher = fetch, onContact) {
  if (!hasKey(engine)) throw new Error("Set up your AI model before requesting a translation.");
  if (!engine.top.network.config.metadata?.page_peer_networks
      || url !== engine.top.network.config.metadata.page_peer_networks.lingo) {
    throw new Error("Translation destination is outside the page peer policy.");
  }
  const { name, base, origin } = networkLocation(url);
  const peerBase = base.replace(/\/$/, "");
  const peerKey = `${peerBase}::${name}`;
  const chain = [`${engine.top.base}::${engine.top.network.name}`];
  engine.registry.checkCycle(chain, peerBase, name);
  onContact?.();
  const { manifest, entry } = await loadPublishedPeer(url, signal, fetcher);
  if (typeof entry.hocon !== "string") throw new Error("The peer did not publish a network definition.");
  const definition = new URL(entry.hocon, base);
  if (definition.origin !== origin || definition.username || definition.password || manifest.coded_tools) {
    throw new Error("The translation route permits only same-origin declarative network data.");
  }
  const config = parseHocon(await publicFile(definition.href, signal, fetcher));
  const network = new AgentNetwork(config, name);
  const validation = validateNetwork(network);
  if (validation.errors.length || network.findFrontMan() !== entry.front_man
      || config.tools.some(tool => tool.class || tool.args?.url)) {
    throw new Error("The translation network failed validation.");
  }
  const trace = engine.trace;
  const denyHop = () => { throw new Error("The translation route does not authorize additional peer or MCP calls."); };
  const llm = activeModel(engine, signal);
  const span = trace.start("remote_call", { url, method: "fetch-and-run-locally", purpose: "Translation" });
  try {
    signal.throwIfAborted();
    let recorded = false;
    const model = { ...llm, chat: args => {
      if (!recorded) { onSend(); recorded = true; }
      return llm.chat(args);
    } };
    const result = await runAgent({
      network, llm: model, trace, displayOrigin: origin, baseOrigin: base,
      isTop: false, frontMan: network.findFrontMan(), history: [], slyData: {},
      resolveRemote: denyHop, resolveMcp: denyHop, resolveLink: denyHop,
      requestConsent: async () => "decline", maxSteps: engine.callerMaxSteps(),
      modelOverride: engine.modelOverride || engine.callerModel(), routerBaseUrl: llm.baseUrl,
      mock: false, composition: { agentCalls: 0, maxAgentCalls: 8, deadline: Date.now() + 20_000 },
    }, network.findFrontMan(), JSON.stringify(payload), span, [...chain, peerKey]);
    signal.throwIfAborted();
    const text = safeAnswer(result);
    trace.end(span, { outcome: "answered" });
    return text;
  } catch (error) {
    trace.fail(span, error);
    throw error;
  }
}
