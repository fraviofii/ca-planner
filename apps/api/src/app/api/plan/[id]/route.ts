import { NextResponse } from "next/server";
import { withUser } from "@/with-user";
import { readJson } from "@ca-planner/core/server/http";
import { getPlanOccurrence, removePlanOccurrence, updatePlanOccurrence, type PlanChanges, type PlanScope } from "@ca-planner/core/server/operations/plan";

export const dynamic = "force-dynamic";

const scopeOf = (value: unknown): PlanScope => (value === "future" ? "future" : "one");

/** GET /api/plan/:id?day=AAAA-MM-DD — o que a página de edição carrega. */
export const GET = withUser<{ id: string }>(async (db, req, { params }) => {
  const { id } = await params;
  return NextResponse.json(await getPlanOccurrence(db, id, new URL(req.url).searchParams.get("day")));
});

/** PATCH /api/plan/:id { day, scope: one|future, … } — 201 quando a série foi cortada em duas. */
export const PATCH = withUser<{ id: string }>(async (db, req, { params }) => {
  const { id } = await params;
  const { scope, ...changes } = await readJson<PlanChanges & { scope?: string }>(req);
  const { row, split } = await updatePlanOccurrence(db, id, scopeOf(scope), changes);
  return NextResponse.json(row, { status: split ? 201 : 200 });
});

/** DELETE /api/plan/:id?day=AAAA-MM-DD&scope=one|future */
export const DELETE = withUser<{ id: string }>(async (db, req, { params }) => {
  const { id } = await params;
  const query = new URL(req.url).searchParams;
  return NextResponse.json({ ok: true, removed: await removePlanOccurrence(db, id, scopeOf(query.get("scope")), query.get("day")) });
});
