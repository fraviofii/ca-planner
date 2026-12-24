import { jsonBody, withAdmin } from "@/with-user";
import { inviteUser, listUsers } from "@ca-planner/core/server/auth/users";

export const dynamic = "force-dynamic";

export const GET = withAdmin(async () => Response.json({ users: await listUsers() }));

/** Cria a conta e devolve o convite. O token aparece só nesta resposta. */
export const POST = withAdmin(async (_user, req) => {
  const { id, token } = await inviteUser(await jsonBody(req));
  return Response.json({ id, token, purpose: "INVITE" }, { status: 201 });
});
