# Undo Fold

This application changes the shape of a long form when someone pauses. It
can open a field explanation, offer an example, fold a section or reorder its
fields. Changes from the pause rules show their reason and rule, with **Undo**
and **Show original**. The optional assistant can explain changes and apply
these four operations on request. The page shows what will change next to the
affected field or section. You can select **Stop** before the change applies
about 2.5 seconds later. An applied change shows **Changed by the assistant.**
with an **Undo** button in the same note.

- **Applicants** can try the form, keep their answers in the browser and review
  them locally.
- **Form owners** can see which adaptations ran, which facts went to peers and
  what a reversible intervention looks like.
- **Developers** can call the public coach for a typed plan, then validate and
  apply its operations using their own site's controls.

## One-minute demo, no model key

1. Select **Try the pause demo**. It simulates an eight-second pause at **Bringing a companion?** and makes four changes at once: an explanation opens, an example appears, the companion fields move next to the question, and the payment section folds.
2. Read a **Why this changed** note. It names the rule and its version. Select **Show original** to see that spot as it was.
3. Turn **Adaptive help** off. The original layout returns. The header still reads **0 entered values shared**.

The demo uses the form's local copy of the coach's public rules and contacts no other site.

## Try it

Use Node.js 22.15 or newer. From the repository root, select the local addresses
and stage two independent static folders.

```sh
node scripts/set_addresses.mjs --local
node scripts/stage_sites.mjs local-bundle
```

The `local-bundle` folder must not exist yet, and the second command stops with an `EEXIST` error if it does. To run again, remove the folder or pick a new name.

Start each server in its own terminal. Open the application URL printed by the
first server. The two servers use distinct loopback hostnames so the runtime's
loopback key cookie is scoped to its own host.

```sh
node scripts/serve_local.mjs site local-bundle
node scripts/serve_local.mjs coach local-bundle
```

**Without a key.** Follow [Try it by hand](site/README.md#try-it-by-hand). The
default pause path and **Try the pause demo** use the coach's versioned public
rules copied at build time. No inference or peer contact is required. To try the
live read without a key, opt into **Use the live coach on my next pause** and
approve Peer Preflight, then the coach, when prompted. The browser uses the runtime's
public action bridge for both reads. Peer Preflight must be able to reach the coach's
exact network URL. For a live browser check against the hosted coach, stage the
public preset and open the application on its configured origin.

**With a key.** Open **AI model settings**, select a CORS-enabled provider and
tool-capable model, and add your own provider key. Try “Why did the payment section
fold?” after the pause demo. Undo the demo's example, then ask “Show an example
of a companion.” The note previews the change from hidden to shown and briefly
offers **Stop**. After the example opens, the note offers **Undo**.
The assistant asks before undoing a change or switching its view on your behalf.
The sample confirmation still asks first. Use the live-coach option and a real
eight-second pause to try an isolated event turn that explains the returned rule reasons. For the
latest paused field, choose a request language below its explanation and select
**Translate explanation**. Approve Peer Preflight and the translation destination in
order. Language options are request choices. Availability at the translation peer
and the quality of any reply are Unverified. Remove your saved profile in the
runtime settings when you finish and close the tab.

**Where your key is kept.** **Save and start** saves the key in this browser's `localStorage`, which every page on the same origin shares, and in the tab's `sessionStorage`. On the public site that origin is `driedsandwich.github.io`: scripts on any page there can read the key, including pages outside this project, and our other agentic pages there will use the saved setup. Do not enter a key on a shared computer. To remove it, open **AI model settings** and **Advanced settings**, choose the setup, select **Delete setup**, and close every tab where you entered it. A copy hosted elsewhere shares the key with the pages of its own origin in the same way. The one-minute demo needs no key.

**Which model.** Chat needs a model that can call tools. `gpt-5.5` worked on the public page on December 23, 2026. OpenAI refused `gpt-6-luna` and `gpt-5.6-luna` in our tests: their default reasoning setting does not accept tools through Chat Completions, which this runtime uses. The organizer's default model was not tested.

**Models tried.** On December 23, 2026, chat on the public site showed an example
and folded a section with `gpt-5.5`. The example request also worked with
`qwen3.8-27b`. The default model is Unverified. A small tool-capable chat model
is the intended starting point. The form rules require zero model calls. The main network delegates
one explanation task and has six model steps per invocation. The configured model
hint is visible in each network definition. No minimum parameter count has been
measured.

## Public bridge reads

Find the exact public network URLs in [the address table](config/addresses.json).
Take the directory before the published network name as the site base. Fetch
`agent-manifest.json`, select the exact network entry, and read `actions.bridge`.
Use the nsDeploy action bridge client to connect, request its catalog, and invoke
an advertised `read` with a unique request ID. Obtain user consent before contacting
another origin. Both sites publish their bridge reads to every caller origin
(`callerOrigins: ["*"]`). The executable adapters run on their owner's origin.

- Coach **list_operations** takes `{}` and returns
  `{"version":"1.0.0","operations":[{"name":"set_help","inputSchema":{...},"reversible":true}, ...]}`.
  The four names are `set_help`, `offer_example`, `collapse_section` and `reorder_fields`.
  The field operations take `fieldId`. Collapse takes `sectionId`. Reorder takes
  `sectionId` and the complete ordered `fieldIds` list.
- Coach **plan_for_pause** takes an ordered public form shape and a pause.

  ```json
  {
    "form": {
      "sections": [
        { "id": "contact", "fields": [
          { "id": "preferred_channel", "type": "select", "required": true }
        ] }
      ]
    },
    "pause": { "fieldId": "preferred_channel", "elapsedMs": 8000, "entries": 2, "exits": 1 }
  }
  ```

  ```json
  {
    "ok": true,
    "version": "1.0.0",
    "operations": [
      {
        "name": "set_help",
        "args": { "fieldId": "preferred_channel" },
        "reason": "A short explanation is available for the field where you paused.",
        "rule": 1
      }
    ]
  }
  ```

  A field may include a public `label`. Every object rejects additional keys,
  including answer and value keys. Validate returned operations against your own
  form and apply them through your site's reversible action handlers.
- Application **describe_form** takes `{}` and returns the published form
  structure. Example excerpt from a response:

  ```json
  {
    "sections": [
      { "id": "about", "fields": [{ "id": "attendee_name", "type": "text", "required": true }] }
    ]
  }
  ```

  It returns the public original structure, including all sections and fields,
  independent of transient changes and entries in anyone's form. The application
  network exposes only this structural read to peer agents. The coach exposes its
  two planning reads. Local form controls remain on the application page.

## Address changes, checks and hosting

Edit [the address table](config/addresses.json), then run
`node scripts/set_addresses.mjs --public` or `--local`. The script rebuilds the
HOCON, manifest, resolved networks, links, discovery, bridge shells and the local
rules copy. Run `node scripts/set_addresses.mjs --check` to check the active
preset and the generated files.

```sh
node --test 'site/tests/*.test.mjs' 'coach/tests/*.test.mjs'
node scripts/check_partner.mjs --local-pair
```

The local pair command needs both running local servers and the local preset. It
checks both directions and additionally checks each published artifact as a generic
caller. `node scripts/check_partner.mjs --staged-pair local-bundle` runs the same
four checks against staged files and declared headers. Use
`node scripts/check_partner.mjs --peer preflight`, `--peer coach` or
`--peer lingo` from a networked environment to check a public peer from the
application's configured public origin.

Select `--public`, stage a fresh bundle, and use HTTPS for both directories.
Publish each staged directory at its configured base. The application bundle
includes `.nojekyll` for GitHub Pages. The coach includes a Vercel header
configuration. The bundles include `_headers` for compatible hosts. Require
`Access-Control-Allow-Origin: *` on `agent-manifest.json`, the resolved
`<network>.network.json`, `links.json`, `agent-mcp.json`,
`.well-known/nsdeploy.json` and `.well-known/nsdeploy-agent.json`. Serve
`runtime/sandbox-worker.js` with this policy when the host allows custom headers.

```text
Content-Security-Policy: default-src 'none'; script-src blob:; connect-src 'none'; worker-src 'none'
```

Allow cross-origin framing of `bridge/action-bridge.html` and serve its modules
as JavaScript. Verify the actual deployment headers with `scripts/check_partner.mjs` before
listing it. When hosted, the two exact network URLs can be submitted to the
[organizer's agentic websites list](https://github.com/cognizant-ai-labs/agentic-web/blob/main/docs/agentic_websites.md).

## Limits

**Submit** displays a confirmation preview on the page.
It sends nothing and enrolls nobody. The page's Data shared ledger covers peer
requests in that tab. Chat messages and the
page data the assistant reads go to the visitor's chosen model provider. Peer
plans and translations are treated as data. Translations are displayed as
unverified text beside the fixed help. The translation path allows only the
configured named network and declarative data, and forbids additional peer hops.
Hosted pages that share an origin share the browser's origin trust boundary.

Sources: [Agentic Web organizer tools and MVP profile](https://github.com/cognizant-ai-labs/agentic-web),
[nsDeploy browser runtime](https://github.com/cognizant-ai-lab/nsdeploy),
[Neuro SAN HOCON reference](https://github.com/cognizant-ai-lab/neuro-san).

## License

Project code is [Apache-2.0](LICENSE). The agent network runs in the page on the challenge organizer's browser runtime, release 0.2.3, copied unchanged with its [license](runtime/LICENSE.txt). The organizer's scripts and templates are also unchanged copies; their [source](vendor/agentify-website/SOURCE.md) and [license](vendor/agentify-website/LICENSE) are in the same folder.
