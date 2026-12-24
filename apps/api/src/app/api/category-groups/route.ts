import { NextResponse } from "next/server";
import { withUser } from "@/with-user";
import { badRequest, readJson } from "@ca-planner/core/server/http";

export const dynamic = "force-dynamic";

/** POST /api/category-groups { name } */
export const POST = withUser(async (db, req) => {
  const body = await readJson<{ name?: string }>(req);
  const name = body.name?.trim();
  if (!name) return badRequest("Nome obrigatório.");
  const count = await db.categoryGroup.count();
  try {
    const g = await db.categoryGroup.create({ data: { userId: db.$userId, name, sortOrder: count } });
    return NextResponse.json(g, { status: 201 });
  } catch {
    return badRequest("Já existe um grupo com esse nome.", 409);
  }
});
