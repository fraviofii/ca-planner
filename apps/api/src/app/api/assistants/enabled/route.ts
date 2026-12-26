import { jsonBody, withManager } from "@/with-user";
import { setAssistantsEnabled } from "@ca-planner/core/server/auth/assistants";

export const dynamic = "force-dynamic";

/** PUT { enabled } → liga ou desliga para a instalação inteira. */
export const PUT = withManager(async (req) => {
  await setAssistantsEnabled((await jsonBody(req)).enabled);
  return Response.json({ ok: true });
});
