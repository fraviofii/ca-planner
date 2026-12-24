import { jsonBody, withAccount } from "@/with-user";
import { allowAttempt, clearAttempts } from "@ca-planner/core/server/auth/limiter";
import { changePassword } from "@ca-planner/core/server/auth/users";

export const dynamic = "force-dynamic";

export const PUT = withAccount(async (user, req) => {
  const { current, password } = await jsonBody(req);
  if (typeof current !== "string" || !current || current.length > 1000) return Response.json({ error: "Informe a senha atual." }, { status: 400 });
  if (!allowAttempt(req, user.email)) return Response.json({ error: "Tentativas demais. Espere 15 minutos." }, { status: 429 });
  await changePassword(user.id, current, password, user.sessionId);
  clearAttempts(user.email);
  return Response.json({ ok: true });
});
