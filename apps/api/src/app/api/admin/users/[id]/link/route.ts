import { jsonBody, withAdmin } from "@/with-user";
import { AccountError } from "@ca-planner/core/server/auth/error";
import { allowAttempt, clearAttempts } from "@ca-planner/core/server/auth/limiter";
import { checkLogin, issueUserLink } from "@ca-planner/core/server/auth/users";

export const dynamic = "force-dynamic";

/**
 * Um link novo; o anterior deixa de valer. Para quem já tem senha, o link abre a conta da
 * pessoa: exige a senha de quem administra em `current`.
 */
export const POST = withAdmin<{ id: string }>(async (admin, req, { params }) => {
  const { current } = await jsonBody(req);
  const confirm = async () => {
    if (typeof current !== "string" || !current || current.length > 1000) throw new AccountError("Informe a sua senha.");
    if (!allowAttempt(req, admin.email)) throw new AccountError("Tentativas demais. Espere 15 minutos.", 429);
    if ((await checkLogin(admin.email, current))?.id !== admin.id) throw new AccountError("A sua senha não confere.", 403);
    clearAttempts(admin.email);
  };
  return Response.json(await issueUserLink((await params).id, confirm));
});
