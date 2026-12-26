/**
 * A ponte: o Claude Desktop a inicia e fala com ela pela entrada e saída padrão; ela repassa a
 * /api/mcp de um servidor CA Planner. Só duas operações, listar e chamar ferramentas; regras,
 * permissões e limites ficam no servidor.
 *
 * Só MCP vai para a saída padrão. O registro vai para a saída de erro, sem chave, argumentos
 * nem resultados.
 */
import { Server } from "@modelcontextprotocol/server";
import { serveStdio } from "@modelcontextprotocol/server/stdio";
import type { Tool } from "@modelcontextprotocol/client";
import { BridgeError, createRemote } from "./remote";

/** Postos por build.ts: o que o servidor publicava quando a ponte foi feita. */
declare const __VERSION__: string;
declare const __INSTRUCTIONS__: string;
declare const __TOOLS__: Tool[];

console.log = console.info = console.debug = console.error;

const remote = createRemote({ url: process.env.CA_PLANNER_URL, key: process.env.CA_PLANNER_KEY }, __VERSION__);
const readOnly = new Set(__TOOLS__.filter((t) => t.annotations?.readOnlyHint).map((t) => t.name));

const reason = (e: unknown) => (e instanceof BridgeError ? e.message : `erro inesperado (${e instanceof Error ? e.name : "desconhecido"})`);

function createServer() {
  const server = new Server({ name: "ca-planner", title: "CA Planner", version: __VERSION__ }, { capabilities: { tools: {} }, instructions: __INSTRUCTIONS__ });

  // Sem servidor, a lista guardada: o Claude inicia normalmente e a chamada explica o problema.
  server.setRequestHandler("tools/list", async () => {
    try {
      return { tools: await remote.listTools() };
    } catch (e) {
      console.error(`Lista de ferramentas guardada, sem o servidor: ${reason(e)}`);
      return { tools: __TOOLS__ };
    }
  });

  server.setRequestHandler("tools/call", async ({ params }) => {
    try {
      const { content, isError, structuredContent } = await remote.callTool(params.name, params.arguments);
      return { content, ...(isError ? { isError } : {}), ...(structuredContent ? { structuredContent } : {}) };
    } catch (e) {
      console.error(`${params.name}: ${reason(e)}`);
      let text = e instanceof BridgeError ? e.message : "O servidor deu uma resposta inesperada. Tente de novo; se continuar, atualize o CA Planner e a extensão.";
      // Repetir uma alteração poderia fazê-la duas vezes.
      if (!readOnly.has(params.name) && !(e instanceof BridgeError && e.unsent)) text += " A alteração pode ter sido feita: confira no CA Planner antes de repetir.";
      return { isError: true, content: [{ type: "text", text }] };
    }
  });
  return server;
}

serveStdio(createServer, { onerror: (e) => console.error(`Erro na conversa com o assistente: ${e.name}`), maxSubscriptions: 0 });
