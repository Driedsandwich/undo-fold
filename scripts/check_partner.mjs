import { registerHooks } from "node:module";
import { readFile } from "node:fs/promises";
import path from "node:path";

const script = new URL("../vendor/agentify-website/scripts/check_partner.mjs", import.meta.url);
const runtime = new URL("../runtime/", import.meta.url);
const hook = registerHooks({
  resolve(specifier, context, nextResolve) {
    if (context.parentURL === script.href && specifier.startsWith("../runtime/")) {
      return nextResolve(new URL(specifier.slice("../runtime/".length), runtime).href, context);
    }
    return nextResolve(specifier, context);
  },
});
try {
  const { PartnerCheck } = await import(script);
  const [mode, value, ...rest] = process.argv.slice(2);
  const config = JSON.parse(await readFile(new URL("../config/addresses.json", import.meta.url), "utf8"));
  if (mode === "--local-pair" || mode === "--staged-pair") {
    const staged = mode === "--staged-pair";
    if (config.active !== "local" || rest.length || staged !== Boolean(value)) {
      throw new Error("Select the local preset. Use --local-pair or --staged-pair <local bundle>.");
    }
    for (const [role, caller] of [["site", "coach"], ["coach", "site"]]) {
      const origin = config.local[role];
      const url = new URL(config[role].network, origin + "/").href;
      const request = staged ? await stagedFetch(path.resolve(value, role), origin) : fetch;
      for (const args of [[url, "--origin", config.local[caller]], [url]]) {
        const result = await PartnerCheck.main(args, request, console.log);
        if (result !== 0) process.exitCode = result;
      }
    }
  } else if (mode === "--peer") {
    if (!["preflight", "lingo", "coach"].includes(value) || rest.length) throw new Error("Choose preflight, lingo or coach.");
    const target = config[value].url ?? new URL(config[value].network, config[value].public).href;
    process.exitCode = await PartnerCheck.main([target, "--origin", new URL(config.site.public).origin], fetch, console.log);
  } else {
    process.exitCode = await PartnerCheck.main(process.argv.slice(2), fetch, console.log);
  }
} finally {
  hook.deregister();
}

async function stagedFetch(root, origin) {
  const text = await readFile(path.join(root, "_headers"), "utf8");
  const rules = new Map(text.trim().split(/\n\n/).map(block => {
    const [file, ...lines] = block.split("\n");
    return [file, Object.fromEntries(lines.map(line => line.trim().split(/: (.*)/).slice(0, 2)))];
  }));
  return async target => {
    const url = new URL(target);
    if (url.origin !== origin || !/^\/[a-z0-9_./-]+$/i.test(url.pathname)) throw new Error("Staged requests stay within the selected bundle.");
    const headers = { ...rules.get(url.pathname) };
    if (/\.m?js$/.test(url.pathname)) headers["Content-Type"] = "text/javascript";
    try {
      return new Response(await readFile(path.join(root, url.pathname)), { headers });
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
      return new Response(null, { status: 404, headers });
    }
  };
}
