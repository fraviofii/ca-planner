/**
 * Gera a extensão do Claude Desktop: um arquivo com a ponte e tudo que ela usa, o manifesto e
 * o ícone, em release/CA-Planner.mcpb.
 *
 *   npm run build -w @ca-planner/bridge            # ou: tsx build.ts <outra pasta>
 */
import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { build } from "esbuild";
import { INSTRUCTIONS, serveAssistant } from "@ca-planner/core/server/assistant/server";

const HERE = import.meta.dirname;
const out = path.resolve(process.argv[2] ?? path.join(HERE, "../../release"));
const stage = path.join(HERE, "dist", path.basename(out));
const read = (file: string) => JSON.parse(readFileSync(path.join(HERE, file), "utf8"));

/** A lista de ferramentas exatamente como o servidor a publica. Listar não toca no banco. */
async function publishedTools(): Promise<Array<{ name: string; description: string }>> {
  const req = new Request("http://localhost/api/mcp", {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
  });
  const text = await (await serveAssistant(null as never, null as never, req, (e) => { throw e; })).text();
  const json = text.startsWith("{") ? text : text.split("\n").find((l) => l.startsWith("data: {"))!.slice("data: ".length);
  return JSON.parse(json).result.tools;
}

const { version } = read("package.json");
const tools = await publishedTools();
if (!tools.length) throw new Error("O servidor não publicou nenhuma ferramenta.");

rmSync(stage, { recursive: true, force: true });
mkdirSync(path.join(stage, "server"), { recursive: true });
mkdirSync(out, { recursive: true });
await build({
  entryPoints: [path.join(HERE, "src/main.ts")],
  outfile: path.join(stage, "server/index.cjs"),
  bundle: true,
  platform: "node",
  format: "cjs",
  target: "node20",
  minify: true,
  legalComments: "none",
  logLevel: "warning",
  define: { __VERSION__: JSON.stringify(version), __INSTRUCTIONS__: JSON.stringify(INSTRUCTIONS), __TOOLS__: JSON.stringify(tools) },
});
const manifest = { ...read("manifest.json"), version, tools: tools.map(({ name, description }) => ({ name, description })) };
writeFileSync(path.join(stage, "manifest.json"), JSON.stringify(manifest, null, 2));
cpSync(path.join(HERE, "../desktop/build/icon.png"), path.join(stage, "icon.png"));

// O pacote só exporta a biblioteca; o comando fica numa pasta ao lado dela.
const cli = path.join(path.dirname(createRequire(import.meta.url).resolve("@anthropic-ai/mcpb/cli")), "cli/cli.js");
const file = path.join(out, "CA-Planner.mcpb");
rmSync(file, { force: true });
execFileSync(process.execPath, [cli, "pack", stage, file], { stdio: ["ignore", "ignore", "inherit"] });
if (!existsSync(file)) throw new Error("O mcpb não gerou o arquivo.");
console.log(`${file} · versão ${version} · ${tools.length} ferramentas`);
