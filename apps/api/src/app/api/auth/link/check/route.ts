import { jsonBody, publicRoute } from "@/with-user";
import { describeLink } from "@ca-planner/core/server/auth/users";

export const dynamic = "force-dynamic";

/** POST, e não GET: o token não pode ficar em endereço nem em registro de acesso. */
export const POST = publicRoute(async (req) => Response.json(await describeLink((await jsonBody(req)).token)));
