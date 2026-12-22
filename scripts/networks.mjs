import { readFile } from "node:fs/promises";
import { parseHocon } from "../runtime/hocon.js";

const templates = new URL("../vendor/agentify-website/templates/", import.meta.url);
const hocon = parseHocon(await readFile(new URL("network.hocon", templates), "utf8"));
const manifestTemplate = JSON.parse(await readFile(new URL("agent-manifest.json", templates), "utf8"));

const definitions = {
  site: {
    description: "Get help with the workshop form or ask about a change you can undo.",
    queries: ["Why did the payment section fold?", "Show an example of a companion.", "Show the sample confirmation.", "Can you enroll me in a real workshop?"],
    front: "guide",
    actions: ["set_help", "offer_example", "collapse_section", "reorder_fields", "undo_change", "show_original", "review_inputs", "preview_confirmation", "describe_form"],
    limits: "This sample cannot register anyone, accept payments, edit answers, or operate another website. Refer exact answers, translations and actual review of entries to the form controls.",
    instructions: `You help with the {site_name} sample form.
{grounding_rules}
- Call website_review_inputs for actual IDs, current changes, fixed help and the submission version. If that tool is absent, call website_describe_form if offered and direct the visitor to the form page for interactive help.
- Answer in everyday words. Name sections, questions and buttons as the form shows them. Do not print internal field names, change IDs, JSON or code from a read.
- Delegate explanations of changes to explain_change. Pass only the visible reason and the rule provenance from the read result. Keep the reason and rule provenance accurate.
- Open help, show an example, fold a section or reorder fields only when the visitor asks for that change. The page shows the proposed change and briefly offers Stop. Applied changes offer Undo. Use the ID and order from the form read. Keep the companion question first when reordering.
- If the visitor asks you to undo a change or switch its view, use the change ID from the form read and let the browser ask for approval.
- For the sample confirmation, require a recent read and the local review. Let the browser ask for approval. The sample sends no data.
- The local translation control handles peer checks, consent and translation for the latest paused field. Direct the visitor there when requested.
- For a browser pause event, explain only the supplied deterministic reasons and delegate to explain_change. Never call a site action for that event.
{cruse_rules}`,
    specialist: `You explain visible form changes to the {site_name} guide.
{grounding_rules}
Use only the reason and provenance in the guide's request. Explain them in one plain sentence without adding facts. Never call an action, propose a widget, or ask the visitor for answers.`,
  },
  coach: {
    description: "Discover reversible form help and explain a deterministic pause plan.",
    queries: ["Which operations can the form undo?", "What information do you need for a pause plan?", "Can you submit a form for me?"],
    front: "coach",
    actions: ["list_operations", "plan_for_pause"],
    limits: "Never request sample or real entered answers. The coach cannot apply changes or submit a form. It only publishes operation schemas and deterministic proposals.",
    instructions: `You explain the public rules for {site_name}.
{grounding_rules}
- Use website_list_operations to describe supported operations. If it is unavailable, direct the caller to the published bridge.
- Use website_plan_for_pause only when a caller supplied the public form shape and pause metrics. Pass only those documented fields and omit optional labels. If details are missing, describe what the caller must supply.
- Relay only actual operation IDs, argument values, and rule numbers. You may explain or rephrase reasons. Never invent a plan or change any operation. Use plain text for every plan.
{cruse_rules}`,
  },
};

function callable(name, description, instructions, tools) {
  return {
    name, function: { description, parameters: {
      type: "object", additionalProperties: false, required: ["request"],
      properties: { request: { type: "string", description: "The request in plain language." } },
    } }, instructions, tools,
  };
}

export function networkFiles(role, { brand, network }, peers, publishedUrl) {
  const design = definitions[role];
  const metadata = { description: design.description, sample_queries: design.queries };
  if (role === "site") metadata.page_peer_networks = peers;
  const shared = hocon.commondefs.replacement_strings;
  const rules = shared.grounding_rules.replace(/TODO: list[^\n]+\nWhen the visitor[^\n]+/, design.limits);
  const cruseRules = role === "coach"
    ? "Return plain text. Do not render widgets or markup for plans."
    : "Use short Markdown by default. Use render_cruse only for a useful report or choice. Keep stable component IDs. Never bind a form or widget to an action. The browser owns action confirmation.";
  const frontTools = design.actions.map(action => `website_${action}`);
  if (design.specialist) frontTools.unshift("explain_change");
  const tools = [callable(design.front, design.description, design.instructions, frontTools)];
  if (design.specialist) tools.push(callable("explain_change", "Explain a recorded change reason in plain language.", design.specialist, []));
  const source = {
    metadata, llm_config: hocon.llm_config, max_steps: 6, cruse: hocon.cruse,
    commondefs: { replacement_strings: { site_name: brand, grounding_rules: rules, cruse_rules: cruseRules } }, tools,
  };
  const front = design.front;
  const manifest = {
    ...manifestTemplate, brand,
    networks: [{ ...manifestTemplate.networks[0], name: network, front_man: front,
      hocon: `./${network}.network.json`, description: design.description,
      sample_queries: design.queries }],
    peer_policy: { mode: "closed", deny_origins: [],
      ...(role === "site" ? { page_allowed_origins: [...new Set(Object.values(peers).map(url => new URL(url).origin))] } : {}),
      note: role === "site"
        ? "The page handles consent and exact destination checks. Agent tools have no direct outbound access."
        : "The coach makes no peer calls." },
    agent_mcp: { ...manifestTemplate.agent_mcp, protocol: "nsdeploy-agent-mcp/v1", network, front_man: front },
    theme: { primary: "#453540" },
    linking: { ...manifestTemplate.linking, protocol: "nsdeploy-link/v1",
      exports: [{ network, front_man: front, aliases: [network, front], url: publishedUrl }] },
    actions: { ...manifestTemplate.actions, agentTools: design.actions },
  };
  return { source, manifest };
}
