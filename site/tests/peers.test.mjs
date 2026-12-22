import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";
import { AgentNetwork } from "../runtime/kernel.js";
import { Engine } from "../runtime/engine.js";
import { TraceBus } from "../runtime/trace.js";
import { bridgeRead, createPeerCalls, validatePlan } from "../peers.mjs";
import { explainPause, runTranslation } from "../agent-events.mjs";
import { addresses } from "../addresses.mjs";
import { ScriptedModel } from "./scripted_model.mjs";

const peers = {
  preflight: { brand: "Test checker", url: "https://checker.example/app/checker" },
  coach: { brand: "Test coach", url: "https://coach.example/patterns" },
  lingo: { brand: "Test translation peer", url: "https://translation.example/translation" },
};
const pause = { fieldId: "companion", elapsedMs: 8000, entries: 2, exits: 1 };

const report = (peer, verdict, details = { findings: [], changes: [] }) => ({
  ok: true, peer: { url: peer.url, name: peer.brand, agentCount: 2 },
  verdict, ...details, fingerprint: "0123456789abcdef0123456789abcdef",
});

function exercise(result, decisions = [true, true]) {
  const events = [];
  const api = createPeerCalls({
    consent: async info => { events.push(["consent", info.destination.url]); return decisions.shift(); },
    record: (peer, fields, detail) => { events.push(["ledger", peer.url, fields, detail]); },
    showCheck: check => { events.push(["check", check]); },
    read: async (url, name, args, { onSend }) => {
      events.push(["bridge", url, name, args]);
      onSend();
      if (name === "check_peer") {
        if (result instanceof Error) throw result;
        return result;
      }
      return { ok: true, version: "1", operations: [] };
    },
    // This is a fake local peer adapter. It does not model the public translation
    // network's supported languages or output format.
    translate: async (url, args, _signal, onSend) => {
      events.push(["invoke", url, args]);
      onSend();
      return "Scripted translation text";
    },
    peers,
  });
  return { events, api };
}

for (const verdict of ["Pass", "Caution"]) {
  test(`the checker’s public ${verdict} response permits a coach call only after both approvals`, async () => {
    const details = verdict === "Caution" ? { detail: "Large result" } : undefined;
    const { events, api } = exercise(report(peers.coach, verdict, details));
    await api.coach(pause);
    assert.deepEqual(events.map(entry => entry[0]), ["consent", "bridge", "ledger", "check", "consent", "bridge", "ledger"]);
    assert.deepEqual(events[1].slice(1), [peers.preflight.url, "check_peer", { url: peers.coach.url }]);
    assert.equal(events[3][1].fingerprint, "0123456789abcdef");
    assert.equal(events[3][1].url, peers.coach.url);
    assert.deepEqual(events[5][3].pause, pause);
    assert.ok(events[5][3].form.sections.flatMap(section => section.fields)
      .every(field => Object.keys(field).join() === "id,type,required"));
  });
}

const invalid = [
  ["Block", report(peers.coach, "Block")],
  ["different exact URL", report({ ...peers.coach, url: peers.coach.url + "/" }, "Pass")],
  ["ok false", { ...report(peers.coach, "Pass"), ok: false }],
  ["lowercase verdict", report(peers.coach, "pass")],
  ["unreadable response", "{not an object"],
  ["refused checker", new Error("Action is not exposed to this caller.")],
  ["timed-out checker", new Error("Action response timed out.")],
];
for (const [name, result] of invalid) {
  test(`${name} stops before any approval or contact with the coach`, async () => {
    const { events, api } = exercise(result);
    await assert.rejects(api.coach(pause), /check/);
    assert.deepEqual(events.map(entry => entry[0]), ["consent", "bridge", "ledger", "check"]);
    assert.equal(events.at(-1)[1].allowed, false);
  });
}

test("declining the checker or the destination prevents the corresponding request", async () => {
  const first = exercise(report(peers.coach, "Pass"), [false]);
  await assert.rejects(first.api.coach(pause), /declined/);
  assert.deepEqual(first.events.map(entry => entry[0]), ["consent", "check"]);
  const second = exercise(report(peers.coach, "Pass"), [true, false]);
  await assert.rejects(second.api.coach(pause), /declined/);
  assert.deepEqual(second.events.map(entry => entry[0]), ["consent", "bridge", "ledger", "check", "consent"]);
});

test("the fake translation peer receives only fixed help text and the selected language", async () => {
  const { events, api } = exercise(report(peers.lingo, "Caution"));
  assert.equal(await api.lingo("companion", "  Spanish  "), "Scripted translation text");
  assert.deepEqual(events.map(entry => entry[0]), ["consent", "bridge", "ledger", "check", "consent", "invoke", "ledger"]);
  assert.deepEqual(events[1][3], { url: peers.lingo.url });
  assert.deepEqual(events[5][2], {
    text: "Choose Yes if someone will come with you. Otherwise, choose No.", language: "Spanish",
  });
  const blocked = exercise(report(peers.lingo, "Block"));
  await assert.rejects(blocked.api.lingo("companion", "Spanish"), /check/);
  assert.equal(blocked.events.some(([event]) => event === "invoke"), false);
});

test("declining translation prevents contact with its network and model provider", async () => {
  const declinedCheck = exercise(report(peers.lingo, "Pass"), [false]);
  await assert.rejects(declinedCheck.api.lingo("companion", "Spanish"), /Peer check declined/);
  assert.deepEqual(declinedCheck.events.map(entry => entry[0]), ["consent", "check"]);
  const declinedTranslation = exercise(report(peers.lingo, "Pass"), [true, false]);
  await assert.rejects(declinedTranslation.api.lingo("companion", "Spanish"), /Peer call declined/);
  assert.deepEqual(declinedTranslation.events.map(entry => entry[0]), ["consent", "bridge", "ledger", "check", "consent"]);
  assert.deepEqual(declinedTranslation.events.at(-1), ["consent", peers.lingo.url]);
});

test("plans with unknown actions, extra arguments or markup in reasons are refused", () => {
  const plan = operation => ({ ok: true, version: "1", operations: [operation] });
  const valid = { name: "set_help", args: { fieldId: "companion" }, reason: "Field help.", rule: 1 };
  assert.equal(validatePlan(plan(valid)).ok, true);
  assert.throws(() => validatePlan(plan({ ...valid, name: "preview_confirmation" })));
  assert.throws(() => validatePlan(plan({ ...valid, args: { fieldId: "companion", value: "local" } })));
  assert.throws(() => validatePlan(plan({ ...valid, reason: "<style>body { display: none }</style>" })));
});

const config = JSON.parse(await readFile(new URL(`../${addresses.site.network}.network.json`, import.meta.url), "utf8"));
function engineWithModel(steps) {
  const model = new ScriptedModel(steps);
  const key = "CANARY-NOT-A-REAL-KEY";
  const engine = new Engine({ byokKey: key, modelOverride: config.llm_config.model_name, trace: new TraceBus() });
  engine.top = {
    base: addresses.site.base.replace(/\/$/, ""),
    network: new AgentNetwork(config, addresses.site.network),
    llm: Object.assign(model, { apiKey: key, baseUrl: "https://router.example/api", mock: false }),
  };
  engine.history = [{ role: "user", content: "A chat message that must not be sent to the peer" }];
  return { model, engine, key };
}

function translatedFixture({ name = "translator", hocon = "./network.json", network } = {}) {
  const calls = [];
  const fetcher = async (url, options) => {
    calls.push({ url, options });
    const value = url.endsWith("/agent-manifest.json")
      ? { networks: [{ name, front_man: "translation_fixture", hocon }],
        llm_router: { base_url: "https://ignored-router.example/api" } }
      : network || { tools: [{
        name: "translation_fixture", function: { description: "Translate in the test fixture." },
        instructions: "This is a fake network used only for a scripted model test.",
        tools: [],
      }] };
    return new Response(JSON.stringify(value));
  };
  return { calls, fetcher };
}

test("the runtime executes the named fake peer locally with no credentialed artifact fetch or private context", async () => {
  const { model, engine, key } = engineWithModel([{ text: "A scripted translation response." }]);
  const url = addresses.lingo.url;
  const payload = { text: "Public help.", language: "Spanish" };
  const fixture = translatedFixture({ name: new URL(url).pathname.split("/").at(-1) });
  let sent = 0;
  assert.equal(await runTranslation(engine, url, payload, AbortSignal.timeout(1000), () => { sent++; }, fixture.fetcher),
    "A scripted translation response.");
  assert.equal(sent, 1);
  assert.equal(fixture.calls.length, 2);
  for (const { options } of fixture.calls) {
    assert.equal(options.credentials, "omit");
    assert.equal(options.redirect, "error");
    assert.doesNotMatch(JSON.stringify(options), new RegExp(key));
  }
  assert.deepEqual(model.calls[0].messages.at(-1), { role: "user", content: JSON.stringify(payload) });
  assert.equal(model.calls[0].messages.length, 2);
  assert.equal(engine.top.llm.baseUrl, "https://router.example/api");
});

test("peer policy, exact resolution and invalid definitions stop before the model call", async () => {
  const { model, engine } = engineWithModel([]);
  const url = addresses.lingo.url;
  const name = new URL(url).pathname.split("/").at(-1);
  const payload = { text: "Public help.", language: "Spanish" };
  const signal = AbortSignal.timeout(1000);
  const expectNoSend = () => assert.fail("invalid peer invoked");
  const forbidden = translatedFixture();
  await assert.rejects(runTranslation(engine, "https://denied.example/translator", payload, signal, expectNoSend, forbidden.fetcher), /outside/);
  assert.equal(forbidden.calls.length, 0);
  for (const [options, error, expected] of [
    [{ name: "wrong_name" }, /exact network name/, 1],
    [{ name, hocon: "https://redirected.example/network.json" }, /same-origin/, 1],
    [{ name, network: { tools: [] } }, /validation/, 2],
  ]) {
    const fixture = translatedFixture(options);
    await assert.rejects(runTranslation(engine, url, payload, signal, expectNoSend, fixture.fetcher), error);
    assert.equal(fixture.calls.length, expected);
  }
  assert.equal(model.calls.length, 0);
});

test("the pause event runs a separate agent turn without chat history or page-write tools", async () => {
  const { model, engine } = engineWithModel([
    { tool: "explain_change", arguments: { request: "Explain rule 1." } },
    { text: "Field help was opened." },
    { text: "The browser opened help for the pause." },
  ]);
  const answer = await explainPause(engine, {
    operations: [{ name: "set_help", args: { fieldId: "companion" }, rule: 1, reason: "Field help was opened." }],
  }, AbortSignal.timeout(1000));
  assert.match(answer, /opened help/);
  assert.deepEqual(model.toolNames(0), ["explain_change"]);
  assert.equal(model.calls[0].messages.length, 2);
  assert.equal(engine.history.length, 1);
});

test("the bridge transport issues catalog and execute over the runtime message channel without inference", async () => {
  const saved = { window: globalThis.window, document: globalThis.document, fetch: globalThis.fetch };
  const listeners = new Set();
  const messages = [];
  const origin = new URL(peers.coach.url).origin;
  let port;
  let removed = false;
  const peer = {
    postMessage(message, to, [channel]) {
      assert.equal(to, origin);
      assert.deepEqual(message, { protocol: "nsdeploy-actions-v1", type: "connect" });
      port = channel;
      channel.onmessage = ({ data }) => {
        messages.push(data);
        const value = data.type === "catalog"
          ? [{ name: "plan_for_pause", effect: "read", availability: "bridge" }]
          : { ok: true, version: "1", operations: [] };
        channel.postMessage({ id: data.id, ok: true, value });
      };
    },
  };
  globalThis.window = {
    addEventListener: (_type, listener) => listeners.add(listener),
    removeEventListener: (_type, listener) => listeners.delete(listener),
  };
  globalThis.document = {
    createElement: () => ({ contentWindow: peer, remove: () => { removed = true; } }),
    body: { append(frame) {
      assert.equal(frame.src, origin + "/bridge/action-bridge.html");
      queueMicrotask(() => {
        for (const receive of listeners) receive({ source: peer, origin, data: { protocol: "nsdeploy-actions-v1", type: "ready" } });
      });
    } },
  };
  globalThis.fetch = async (url, options) => {
    assert.equal(url, origin + "/agent-manifest.json");
    assert.equal(options.credentials, "omit");
    return new Response(JSON.stringify({
      networks: [{ name: "patterns" }], actions: { version: 1, bridge: "./bridge/action-bridge.html" },
    }));
  };
  try {
    const args = { pause };
    let sent = 0;
    const result = await bridgeRead(peers.coach.url, "plan_for_pause", args, {
      signal: AbortSignal.timeout(1000), onSend: () => { sent++; },
    });
    assert.equal(result.ok, true);
    assert.equal(sent, 1);
    assert.deepEqual(messages.map(item => item.type), ["catalog", "execute"]);
    assert.equal(messages[1].name, "plan_for_pause");
    assert.deepEqual(messages[1].args, args);
    assert.ok(messages[1].requestId);
    assert.equal(removed, true);
  } finally {
    Object.assign(globalThis, saved);
    port?.close();
  }
});

test("a composition cycle stops the named translation route before peer contact", async () => {
  const { engine } = engineWithModel([]);
  const url = addresses.lingo.url;
  engine.top.base = new URL("./", url).href.replace(/\/$/, "");
  engine.top.network.name = new URL(url).pathname.split("/").at(-1);
  const fixture = translatedFixture();
  await assert.rejects(runTranslation(engine, url, { text: "Help.", language: "Spanish" },
    AbortSignal.timeout(1000), () => assert.fail("cycle invoked"), fixture.fetcher), /cycle detected/);
  assert.equal(fixture.calls.length, 0);
});

test("the translation invocation stops with an error at the caller's model step limit", async () => {
  const { engine, model } = engineWithModel([
    { tool: "translation_helper", arguments: { request: "Scripted helper request." } },
    { text: "A scripted helper result." },
  ]);
  engine.callerMaxSteps = () => 1;
  const url = addresses.lingo.url;
  const fixture = translatedFixture({
    name: new URL(url).pathname.split("/").at(-1),
    network: { tools: [
      {
        name: "translation_fixture", function: { description: "Fake translation front agent." },
        instructions: "This is a test fixture.", tools: ["translation_helper"],
      },
      {
        name: "translation_helper", function: { description: "Fake helper." },
        instructions: "This is a test fixture.", tools: [],
      },
    ] },
  });
  await assert.rejects(runTranslation(engine, url, { text: "Help.", language: "Spanish" },
    AbortSignal.timeout(1000), () => {}, fixture.fetcher), {
    message: "Agent translation_fixture used all 1 of its steps on tool calls and gave no answer.",
  });
  assert.equal(model.calls.length, 2);
  assert.equal(model.calls[1].messages.at(-1).content, "Scripted helper request.");
});

test("bridgeRead announces contact before its first request to the peer, even when that request fails", async () => {
  const order = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = async url => { order.push(["fetch", String(url)]); throw new Error("network down"); };
  try {
    await assert.rejects(bridgeRead(peers.preflight.url, "check_peer", { url: peers.coach.url }, {
      onContact: () => order.push(["contact"]), onSend: () => assert.fail("nothing was sent"),
    }), /network down/);
  } finally {
    globalThis.fetch = realFetch;
  }
  assert.deepEqual(order.map(item => item[0]), ["contact", "fetch"]);
});

function contactExercise({ stopAt, decisions = [true, true] }) {
  const events = [];
  const api = createPeerCalls({
    consent: async () => decisions.shift(),
    record: (peer, fields, detail) => events.push([peer.url, fields, detail]),
    showCheck: () => {},
    read: async (url, name, args, { onSend, onContact }) => {
      onContact();
      if (stopAt === name) throw new Error("The peer did not publish an action bridge.");
      onSend();
      return name === "check_peer" ? report({ url: args.url, brand: "x" }, "Pass") : { ok: true, version: "1", operations: [] };
    },
    translate: async (_url, _args, _signal, onSend, _fetcher, onContact) => {
      onContact();
      if (stopAt === "translate") throw new Error("Could not read a public peer file (HTTP 404).");
      onSend();
      return "Scripted translation text";
    },
    peers,
  });
  return { events, api };
}

test("the ledger records an approved contact, then whether the call was stopped before its request was sent", async () => {
  const ok = contactExercise({});
  await ok.api.coach(pause);
  assert.deepEqual(ok.events.map(item => [item[0], item[1]]), [
    [peers.preflight.url, "Contact"], [peers.preflight.url, "Network URL"],
    [peers.coach.url, "Contact"], [peers.coach.url, "Public form structure and pause"],
  ]);

  const checker = contactExercise({ stopAt: "check_peer" });
  await assert.rejects(checker.api.coach(pause), /Peer check unavailable/);
  assert.deepEqual(checker.events.map(item => [item[0], item[1]]), [[peers.preflight.url, "Contact"], [peers.preflight.url, "Stopped"]]);
  assert.match(checker.events[1][2], /before the check request was sent: The peer did not publish an action bridge/);

  const coach = contactExercise({ stopAt: "plan_for_pause" });
  await assert.rejects(coach.api.coach(pause), /did not publish/);
  assert.deepEqual(coach.events.slice(-2).map(item => [item[0], item[1]]), [[peers.coach.url, "Contact"], [peers.coach.url, "Stopped"]]);

  const lingo = contactExercise({ stopAt: "translate" });
  await assert.rejects(lingo.api.lingo("companion", "French"), /HTTP 404/);
  assert.deepEqual(lingo.events.slice(-2).map(item => item[1]), ["Contact", "Stopped"]);
  assert.match(lingo.events.at(-1)[2], /before anything was sent to your model provider/);

  const declined = contactExercise({ decisions: [false] });
  await assert.rejects(declined.api.coach(pause), /declined/);
  assert.deepEqual(declined.events, []);
});
