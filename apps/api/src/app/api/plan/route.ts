import { NextResponse } from "next/server";
import { withUser } from "@/with-user";
import { currentMonth } from "@ca-planner/core/dates";
import { readJson } from "@ca-planner/core/server/http";
import { createPlanItem, getMonthPlan, type NewPlanItem } from "@ca-planner/core/server/operations/plan";

export const dynamic = "force-dynamic";

/** GET /api/plan?month=AAAA-MM */
export const GET = withUser(async (db, req) => {
  return NextResponse.json(await getMonthPlan(db, new URL(req.url).searchParams.get("month") ?? currentMonth()));
});

/** POST /api/plan */
export const POST = withUser(async (db, req) => {
  return NextResponse.json(await createPlanItem(db, await readJson<NewPlanItem>(req)), { status: 201 });
});
