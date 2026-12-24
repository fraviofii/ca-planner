import { withAccount } from "@/with-user";
import { endOwnSessions, listSessions } from "@ca-planner/core/server/auth/sessions";

export const dynamic = "force-dynamic";

export const GET = withAccount(async (user) => {
  const sessions = await listSessions(user.id);
  return Response.json({ sessions: sessions.map((s) => ({ ...s, current: s.id === user.sessionId })) });
});

/** ?id= encerra uma; sem id, todas menos a atual. */
export const DELETE = withAccount(async (user, req) => {
  const id = new URL(req.url).searchParams.get("id");
  const ended = await endOwnSessions(user, id ?? undefined);
  if (id !== null && !ended) return Response.json({ error: "Sessão não encontrada." }, { status: 404 });
  return Response.json({ ended });
});
