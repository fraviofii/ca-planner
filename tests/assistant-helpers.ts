/** Um assistente de verdade (o cliente oficial do MCP) falando com a rota, sem rede. */
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import * as mcp from "@test-api/mcp/route";
import { createAssistantKey, setAssistantsEnabled } from "@test-server/auth/assistants";

export async function newKey(userId: string, days = 90): Promise<string> {
  await setAssistantsEnabled(true);
  return createAssistantKey(userId, null, { name: "Teste", days });
}

/** Conecta com a chave. `legacy` usa o protocolo de 2025; senão, o de 2026. */
export async function connect(key: string, { legacy = false } = {}) {
  const statuses: number[] = [];
  const client = new Client({ name: "teste", version: "1" }, { versionNegotiation: { mode: legacy ? "legacy" : { pin: "2026-07-28" } } });
  const fetch = async (url: string | URL | Request, init?: RequestInit) => {
    const req = new Request(url, init);
    req.headers.set("host", "localhost");
    // Só há POST na rota; o Next responde 405 aos outros métodos.
    const resp = req.method === "POST" ? await mcp.POST(req, { params: Promise.resolve({}) }) : new Response(null, { status: 405 });
    statuses.push(resp.status);
    return resp;
  };
  await client.connect(new StreamableHTTPClientTransport(new URL("http://localhost/api/mcp"), { fetch, requestInit: { headers: { Authorization: `Bearer ${key}` } } }));
  return {
    client,
    statuses,
    /** Chama uma ferramenta; devolve o texto e, se deu certo, o objeto. */
    async use(name: string, args: Record<string, unknown> = {}) {
      const r = await client.callTool({ name, arguments: args });
      const text = (r.content as Array<{ text: string }>)[0]!.text;
      return { text, failed: Boolean(r.isError), data: r.isError ? null : (JSON.parse(text) as any) };
    },
  };
}
