import { jsonBody, withUser } from "@/with-user";
import { assistantsEnabled, createAssistantKey, KEY_DAYS, listAssistantKeys, revokeAssistantKey } from "@ca-planner/core/server/auth/assistants";

export const dynamic = "force-dynamic";

export const GET = withUser(async (_db, _req, { userId }) => {
  return Response.json({ enabled: await assistantsEnabled(), days: KEY_DAYS, keys: await listAssistantKeys(userId) });
});

/** POST { name, days } → { key }, a única vez em que a chave aparece. */
export const POST = withUser(async (_db, req, { userId, sessionId }) => {
  return Response.json({ key: await createAssistantKey(userId, sessionId, await jsonBody(req)) }, { status: 201 });
});

/** DELETE ?id= */
export const DELETE = withUser(async (_db, req, { userId }) => {
  await revokeAssistantKey(userId, new URL(req.url).searchParams.get("id") ?? "");
  return Response.json({ ok: true });
});
