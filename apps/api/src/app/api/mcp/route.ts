import { logError, withAssistant } from "@/with-user";
import { serveAssistant } from "@ca-planner/core/server/assistant/server";

export const dynamic = "force-dynamic";

/** O endereço que os assistentes de IA usam (protocolo MCP). Só leitura; ver assistant/tools.ts. */
export const POST = withAssistant((db, req, assistant) => serveAssistant(db, assistant, req, (e) => logError(req, e)));
