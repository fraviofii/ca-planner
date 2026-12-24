import { publicRoute } from "@/with-user";
import version from "@ca-planner/core/api-version.json";
import { isLocalMode } from "@ca-planner/core/server/mode";

export const dynamic = "force-dynamic";

/**
 * Para o CA Planner Connect saber se há um CA Planner aqui e se os dois se entendem.
 *
 * Em api-version.json, `api` sobe quando uma rota muda; `oldestClient`, quando a mudança
 * quebra as telas de um Connect mais antigo, que são as do dia em que ele foi feito.
 */
export const GET = publicRoute(async () => Response.json({ app: "ca-planner", mode: isLocalMode() ? "local" : "server", ...version }), { local: true });
