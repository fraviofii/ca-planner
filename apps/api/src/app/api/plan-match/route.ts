import { NextResponse } from "next/server";
import { withUser } from "@/with-user";
import { readJson } from "@ca-planner/core/server/http";
import { clearPlanMatch, setPlanMatch, type PlanMatchInput } from "@ca-planner/core/server/operations/plan-match";

export const dynamic = "force-dynamic";

/** PUT /api/plan-match { transactionId, itemId, day } */
export const PUT = withUser(async (db, req) => {
  return NextResponse.json(await setPlanMatch(db, await readJson<PlanMatchInput>(req)));
});

/** DELETE /api/plan-match?transactionId= */
export const DELETE = withUser(async (db, req) => {
  await clearPlanMatch(db, new URL(req.url).searchParams.get("transactionId"));
  return NextResponse.json({ ok: true });
});
