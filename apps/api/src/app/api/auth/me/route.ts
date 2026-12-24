import { publicRoute } from "@/with-user";
import { readSession } from "@ca-planner/core/server/auth/sessions";
import { isLocalMode } from "@ca-planner/core/server/mode";

export const dynamic = "force-dynamic";

/** Quem está usando o app; é por aqui que a interface decide se mostra o login. */
export const GET = publicRoute(
  async (req) => {
    if (isLocalMode()) return Response.json({ mode: "local", user: null });
    const user = await readSession(req);
    return Response.json({ mode: "server", user: user && { id: user.id, name: user.name, email: user.email, role: user.role } });
  },
  { local: true },
);
