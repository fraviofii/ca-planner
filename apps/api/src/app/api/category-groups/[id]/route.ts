import { NextResponse } from "next/server";
import { withUser } from "@/with-user";
import { badRequest, readJson } from "@ca-planner/core/server/http";

export const dynamic = "force-dynamic";

export const PATCH = withUser<{ id: string }>(async (db, req, { params }) => {
  const { id } = await params;
  const body = await readJson<{ name?: string }>(req);
  const name = body.name?.trim();
  if (!name) return badRequest("Nome obrigatório.");
  try {
    return NextResponse.json(await db.categoryGroup.update({ where: { id }, data: { name } }));
  } catch {
    return badRequest("Não foi possível renomear (nome duplicado ou grupo inexistente).", 409);
  }
});

/** DELETE — apaga o grupo e suas categorias; transações voltam para "Sem categoria". */
export const DELETE = withUser<{ id: string }>(async (db, _req, { params }) => {
  const { id } = await params;
  try {
    await db.categoryGroup.delete({ where: { id } });
    return NextResponse.json({ ok: true });
  } catch {
    return badRequest("Grupo não encontrado.", 404);
  }
});
