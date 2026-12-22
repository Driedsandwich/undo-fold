import { cp, mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const [target, ...extra] = process.argv.slice(2);
if (!target || extra.length) throw new Error("Usage: node scripts/stage_sites.mjs <new bundle folder>");
const destination = path.resolve(target);
const config = JSON.parse(await readFile(path.join(root, "config/addresses.json"), "utf8"));

await mkdir(destination);
for (const role of ["site", "coach"]) {
  const folder = path.join(root, role);
  const output = path.join(destination, role);
  const base = config.active === "public" ? new URL(config[role].public).pathname : "/";
  const webRoot = role === "coach" ? path.join(output, base) : output;
  await mkdir(webRoot, { recursive: true });
  for (const entry of await readdir(folder, { withFileTypes: true })) {
    if (["runtime", "tests", "README.md"].includes(entry.name) || entry.name.endsWith(".hocon")) continue;
    await cp(path.join(folder, entry.name), path.join(webRoot, entry.name), { recursive: true });
  }
  await cp(path.join(root, "runtime"), path.join(webRoot, "runtime"), {
    recursive: true, filter: file => !/^MISSING_/.test(path.basename(file)),
  });

  const cors = { key: "Access-Control-Allow-Origin", value: "*" };
  const worker = { key: "Content-Security-Policy", value: "default-src 'none'; script-src blob:; connect-src 'none'; worker-src 'none'" };
  const publicFiles = ["agent-manifest.json", `${config[role].network}.network.json`, "links.json", "agent-mcp.json",
    ".well-known/nsdeploy.json", ".well-known/nsdeploy-agent.json"];
  const headers = publicFiles.map(file => ({ source: base + file, headers: [cors] }));
  headers.push({ source: base + "runtime/sandbox-worker.js", headers: [worker] });
  const staticHeaders = headers.map(rule => [rule.source, ...rule.headers.map(({ key, value }) => `  ${key}: ${value}`)].join("\n"));
  await writeFile(path.join(output, "_headers"), staticHeaders.join("\n\n") + "\n");
  if (role === "site") await writeFile(path.join(webRoot, ".nojekyll"), "");
  else await writeFile(path.join(output, "vercel.json"), JSON.stringify({ headers }, null, 2) + "\n");
}
console.log("Staged the application and the coach as two independent static folders.");
