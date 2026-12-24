import { NextResponse } from "next/server";
import { withUser } from "@/with-user";
import { badRequest, readJson } from "@ca-planner/core/server/http";

export const dynamic = "force-dynamic";

export const PATCH = withUser<{ id: string }>(async (db, req, { params }) => {
  const { id } = await params;
  const body = await readJson<{ nickname?: string; itemId?: string }>(req);
  const data: { nickname?: string; itemId?: string } = {};
  if (body.nickname?.trim()) data.nickname = body.nickname.trim();
  if (body.itemId?.trim()) data.itemId = body.itemId.trim();
  if (!Object.keys(data).length) return badRequest("Nada para atualizar.");
  try {
    return NextResponse.json(await db.connection.update({ where: { id }, data }));
  } catch {
    return badRequest("Não foi possível atualizar a conexão.", 409);
  }
});

/** DELETE — remove a conexão; as contas e transações ficam (desvinculadas). */
export const DELETE = withUser<{ id: string }>(async (db, _req, { params }) => {
  const { id } = await params;
  try {
    await db.connection.delete({ where: { id } });
    return NextResponse.json({ ok: true });
  } catch {
    return badRequest("Conexão não encontrada.", 404);
  }
});
