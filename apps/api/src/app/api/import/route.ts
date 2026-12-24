import { NextResponse } from "next/server";
import { withUser } from "@/with-user";
import { badRequest } from "@ca-planner/core/server/http";
import { importSkillJson, type ImportResult } from "@ca-planner/core/server/import-json";

export const dynamic = "force-dynamic";

/** POST /api/import — multipart/form-data com um ou mais campos "files" (JSON da skill). */
export const POST = withUser(async (db, req) => {
  let form: FormData;
  try {
    form = await req.formData();
  } catch {
    return badRequest("Envie multipart/form-data com arquivos JSON.");
  }
  const files = form.getAll("files").filter((f): f is File => f instanceof File);
  if (!files.length) return badRequest("Nenhum arquivo enviado.");

  const results: ImportResult[] = [];
  for (const f of files) results.push(await importSkillJson(db, f.name, await f.text()));
  return NextResponse.json({ results });
});
