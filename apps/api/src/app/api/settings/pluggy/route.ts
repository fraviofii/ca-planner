import { NextResponse } from "next/server";
import { withUser } from "@/with-user";
import { badRequest, readJson } from "@ca-planner/core/server/http";
import { PluggyClient, PluggyError } from "@ca-planner/core/server/pluggy/client";
import { clearPluggyCredentials, getPluggyCredentials, savePluggyCredentials } from "@ca-planner/core/server/settings";

export const dynamic = "force-dynamic";

function mask(id: string): string {
  return id.length <= 8 ? "••••" : `${id.slice(0, 4)}…${id.slice(-4)}`;
}

/** GET → estado atual, sem expor o secret. */
export const GET = withUser(async (db) => {
  const { creds, source } = await getPluggyCredentials(db);
  return NextResponse.json({
    configured: Boolean(creds),
    source,
    clientIdMasked: creds ? mask(creds.clientId) : null,
  });
});

/** PUT { clientId, clientSecret } → testa em POST /auth e, se aceitas, grava no banco. */
export const PUT = withUser(async (db, req) => {
  const body = await readJson<{ clientId?: string; clientSecret?: string }>(req);
  const clientId = body.clientId?.trim();
  const clientSecret = body.clientSecret?.trim();
  if (!clientId || !clientSecret) return badRequest("Informe clientId e clientSecret.");

  try {
    await new PluggyClient({ clientId, clientSecret }).testCredentials();
  } catch (e) {
    const msg = e instanceof PluggyError ? e.message : `Não foi possível validar na Pluggy: ${(e as Error).message}`;
    return badRequest(msg, 502);
  }

  await savePluggyCredentials(db, { clientId, clientSecret });
  return NextResponse.json({ ok: true, source: "db", clientIdMasked: mask(clientId) });
});

/** DELETE → remove do banco (o .env, se existir, volta a valer). */
export const DELETE = withUser(async (db) => {
  await clearPluggyCredentials(db);
  const { creds, source } = await getPluggyCredentials(db);
  return NextResponse.json({ ok: true, configured: Boolean(creds), source });
});
