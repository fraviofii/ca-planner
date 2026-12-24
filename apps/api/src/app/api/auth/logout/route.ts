import { publicRoute } from "@/with-user";
import { endSession, sessionCookie } from "@ca-planner/core/server/auth/sessions";

export const dynamic = "force-dynamic";

export const POST = publicRoute(async (req) => {
  await endSession(req);
  return Response.json({ ok: true }, { headers: { "Set-Cookie": sessionCookie(null) } });
});
