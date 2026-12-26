import { NextResponse } from "next/server";
import { withUser } from "@/with-user";
import { readJson } from "@ca-planner/core/server/http";
import { setPlanStatus } from "@ca-planner/core/server/operations/plan";

export const dynamic = "force-dynamic";

/** PATCH /api/plan/:id/status { day, status } — o atalho da lista do planejamento. */
export const PATCH = withUser<{ id: string }>(async (db, req, { params }) => {
  const { id } = await params;
  return NextResponse.json(await setPlanStatus(db, id, await readJson<{ day?: string; status?: string }>(req)));
});
