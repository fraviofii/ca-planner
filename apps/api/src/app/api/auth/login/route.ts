import { jsonBody, publicRoute } from "@/with-user";
import { allowAttempt, clearAttempts } from "@ca-planner/core/server/auth/limiter";
import { createSession, endSession, sessionCookie } from "@ca-planner/core/server/auth/sessions";
import { checkLogin, normalizeEmail } from "@ca-planner/core/server/auth/users";

export const dynamic = "force-dynamic";

export const POST = publicRoute(async (req) => {
  const body = await jsonBody(req);
  const email = normalizeEmail(body.email);
  const password = typeof body.password === "string" ? body.password : "";
  if (!email || !password || password.length > 1000) return Response.json({ error: "Informe e-mail e senha." }, { status: 400 });
  if (!allowAttempt(req, email)) return Response.json({ error: "Tentativas demais. Espere 15 minutos." }, { status: 429 });

  const user = await checkLogin(email, password);
  // A mesma resposta para e-mail que não existe, senha errada e conta desativada.
  if (!user) return Response.json({ error: "E-mail ou senha incorretos." }, { status: 401 });
  clearAttempts(email);
  await endSession(req); // a sessão anterior deste navegador, se havia
  const token = await createSession(user.id, req.headers.get("user-agent"));
  return Response.json({ ok: true }, { headers: { "Set-Cookie": sessionCookie(token) } });
});
