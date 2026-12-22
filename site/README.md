# Undo Fold workshop form

To run the form on your own machine you need Node.js 22.15 or newer. From the
repository root, run the first two commands to select the local addresses and stage two
static folders, then start each server in its own terminal. The first server prints
`Open http://127.0.0.1:8080/`; the form loads at that address (the coach is served at
http://localhost:8081/).

```sh
node scripts/set_addresses.mjs --local
node scripts/stage_sites.mjs local-bundle
node scripts/serve_local.mjs site local-bundle
node scripts/serve_local.mjs coach local-bundle
```

The `local-bundle` folder must not exist yet, and the second command stops with an `EEXIST` error if it does. To run again, remove the folder or pick a new name.

The [repository README](../README.md#try-it) has the details, and
`node scripts/set_addresses.mjs --public` restores the published addresses when you finish.
The public address and published network name come from the repository's address
table (`config/addresses.json`).

## How this site uses the Open Agentic Web

- Agent network: `site/undo_fold.network.json` (built from `site/undo_fold.hocon`, listed in `site/agent-manifest.json`). Form Coach publishes `coach/form_coach.network.json`.
- Runtime in the page: the runtime in `site/runtime/` boots from `site/site.js`. The **Optional AI assistant** section holds its chat window, and **AI model settings** is where you may add your own model and key. Nothing runs on a model without one.
- Who can use it: a person (the form and the chat window) or an agent, such as another site's, through `site/bridge/action-bridge.html`. That bridge page shares one read, `describe_form`, from `site/bridge/bridge-actions.js`.
- What it calls: Peer Preflight (`check_peer`), the Form Coach network (`plan_for_pause`) and the Lingo Bridge translation network, each only after you approve. The coach network can be called from other sites in the same way.

## Try it by hand

1. Open **About you** or **Course choice** and edit an answer. Leave **Use
   the live coach on my next pause** unchecked. With **Adaptive help** on, focus
   **Bringing a companion?** for eight seconds, or select **Try the pause demo**.
2. Check that the explanation and example appear, the Payment section folds closed, and the two
   companion fields move below the question, with **Age group** now listed before **Companion name**. In **Bringing a companion?**,
   choose **No** and then **Yes** to see the companion fields return with their
   original answers.
3. In a **Why this changed** note, select **Show original**. The same button
   then reads **Show adapted**; select it to bring the change back. Try
   **Why now?** and **Undo**. Check the rule number, source and version. Replay
   the demo, then turn **Adaptive help** off. The original layout and answers
   return, and waiting eight seconds causes no change. The Data shared ledger
   still says no peer requests were sent and **0 entered values shared**.
4. Select **Review all inputs**, then **Submit**. Press Escape to decline.
   Select **Submit** again and choose **Preview confirmation**. The page shows
   **Nothing was submitted**. Edit an answer to require a fresh review. Clear a required
   answer, such as **Your name**, and select **Review all inputs** again. Check that
   the list shows "Required field" for it, the message reads "Fill in the required
   fields, then review again: Your name.", and **Submit** is disabled.
5. Repeat with a keyboard and at 390 px. Check the controls, notes, consent and
   confirmation dialogs for legible text and visible focus.

The page's fixed rules operate without a model or inference cost. For the live
coach, opt in, focus a field for eight seconds, and read each consent prompt.
In the **Peer check** line of **Data shared**, check the verdict (Pass or Caution),
the fingerprint (the first 16 characters of an identifier Peer Preflight returns for
its check; the page shows it but does not compare it with anything) and the URL.
The URL must match the **Callable pattern** line and the Destination in the approval
window before you approve the coach.
Decline each prompt in turn and confirm that the corresponding request was
skipped. After a successful live call, verify the timestamp, destination, public
field IDs and pause metrics in **Data shared**. The live coach also works without a
key when Peer Preflight can reach the coach's public address.

For chat and translated help, follow the keyed steps in the [repository README](../README.md#try-it).
With a model configured, ask the assistant to open help, show an example, fold
an open section or reorder fields. Check that a note near the target shows what
will change. Select **Stop** during the brief preview to keep the current form.
Ask again and let the change apply. The same note shows **Changed by the
assistant.** Select **Undo** there to restore the previous state.

To check the requests, open your browser's developer tools and use its Network tab (the
list of requests the page makes), and open the assistant's ⚙ Developer view (a
step-by-step log of the run). Check the request order, that model requests go to the
provider you chose in **AI model settings**, and that requests to the coach and Peer
Preflight carry no Authorization header (the header that would hold your own key).
Compare the translation with the original help and check its unverified label.

## Run the automated checks

From the repository root, run the tests and check the active address preset.

```sh
node --test 'site/tests/*.test.mjs' 'coach/tests/*.test.mjs'
node scripts/set_addresses.mjs --check
```
