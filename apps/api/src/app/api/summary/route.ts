import { NextResponse } from "next/server";
import { withUser } from "@/with-user";
import { getSummary } from "@ca-planner/core/server/operations/summary";

export const dynamic = "force-dynamic";

/** GET /api/summary?from=&to=&accountId= */
export const GET = withUser(async (db, req) => {
  const params = new URL(req.url).searchParams;
  return NextResponse.json(await getSummary(db, { from: params.get("from"), to: params.get("to"), accountId: params.get("accountId") }));
});
