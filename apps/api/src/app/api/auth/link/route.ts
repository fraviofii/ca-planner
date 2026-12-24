import { jsonBody, publicRoute } from "@/with-user";
import { clearAttempts } from "@ca-planner/core/server/auth/limiter";
import { createSession, endSession, sessionCookie } from "@ca-planner/core/server/auth/sessions";
import { redeemLink } from "@ca-planner/core/server/auth/users";

export const dynamic = "force-dynamic";

/** Usa um link de convite, de troca de senha ou de instalação, e já entra. */
export const POST = publicRoute(async (req) => {
  const body = await jsonBody(req);
  const user = await redeemLink(body.token, body);
  clearAttempts(user.email);
  await endSession(req);
  const token = await createSession(user.id, req.headers.get("user-agent"));
  return Response.json({ ok: true }, { headers: { "Set-Cookie": sessionCookie(token) } });
});
