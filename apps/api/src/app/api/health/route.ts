import { publicRoute } from "@/with-user";
import { databaseResponds } from "@ca-planner/core/server/owner";

export const dynamic = "force-dynamic";

/** Para o Docker saber se o servidor e o banco respondem. Não conta mais nada. */
export const GET = publicRoute(
  async () => {
    const ok = await databaseResponds();
    return Response.json({ ok }, { status: ok ? 200 : 503 });
  },
  { local: true },
);
