import { jsonBody, withAdmin } from "@/with-user";
import { deleteUser, updateUser } from "@ca-planner/core/server/auth/users";

export const dynamic = "force-dynamic";

export const PATCH = withAdmin<{ id: string }>(async (_user, req, { params }) => {
  await updateUser((await params).id, await jsonBody(req));
  return Response.json({ ok: true });
});

/** Apaga também as finanças da pessoa; exige o e-mail dela em `confirmEmail`. */
export const DELETE = withAdmin<{ id: string }>(async (_user, req, { params }) => {
  await deleteUser((await params).id, (await jsonBody(req)).confirmEmail);
  return Response.json({ ok: true });
});
