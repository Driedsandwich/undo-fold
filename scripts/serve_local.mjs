import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const [role, bundle, ...extra] = process.argv.slice(2);
if (!["site", "coach"].includes(role) || !bundle || (extra.length && (extra.length !== 2 || extra[0] !== "--log"))) {
  throw new Error("Usage: node scripts/serve_local.mjs <site|coach> <staged folder> [--log <file>]");
}
const config = JSON.parse(await readFile(new URL("../config/addresses.json", import.meta.url), "utf8"));
if (config.active !== "local") throw new Error("Select and stage the local address preset first.");
const origin = new URL(config.local[role]);
const server = new URL("../vendor/agentify-website/scripts/serve_site.mjs", import.meta.url);
process.argv = [process.execPath, fileURLToPath(server), path.resolve(bundle, role),
  "--host", "127.0.0.1", "--port", origin.port, "--open-as", origin.hostname, ...extra];
await import(server);
