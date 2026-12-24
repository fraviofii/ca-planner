import { NextResponse } from "next/server";
import { withUser } from "@/with-user";
import { badRequest, readJson } from "@ca-planner/core/server/http";
import { addDays, isValidDay, todayDay } from "@ca-planner/core/dates";
import { syncConnection } from "@ca-planner/core/server/sync";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

/** POST /api/connections/:id/sync { from?, to?, days? } — padrão: últimos 30 dias até ontem (D-1). */
export const POST = withUser<{ id: string }>(async (db, req, { params }) => {
  const { id } = await params;
  const body = await readJson<{ from?: string; to?: string; days?: number }>(req);

  const to = body.to && isValidDay(body.to) ? body.to : todayDay();
  const days = Number(body.days) > 0 ? Math.min(Number(body.days), 366) : 30;
  const from = body.from && isValidDay(body.from) ? body.from : addDays(to, -days);
  if (from > to) return badRequest("Período inválido: início posterior ao fim.");

  const conn = await db.connection.findUnique({ where: { id } });
  if (!conn) return badRequest("Conexão não encontrada.", 404);

  const result = await syncConnection(db, id, from, to);
  return NextResponse.json(result, { status: result.ok ? 200 : 502 });
});
