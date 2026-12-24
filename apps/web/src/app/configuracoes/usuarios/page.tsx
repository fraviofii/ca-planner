"use client";

import { useCallback, useEffect, useState } from "react";
import { api, type UserDto } from "@ca-planner/core/client";
import { useAuth } from "@/components/AuthGate";
import { ErrorBox, Field } from "@/components/FormBits";

const STATUS = {
  ACTIVE: { label: "Ativo", className: "bg-emerald-50 text-emerald-700" },
  INVITED: { label: "Convidado", className: "bg-amber-50 text-amber-700" },
  DISABLED: { label: "Desativado", className: "bg-slate-100 text-slate-600" },
} as const;

type IssuedLink = { name: string; url: string; purpose: "INVITE" | "RESET" };

/** No Connect as telas têm um endereço só delas; o link precisa ser o do servidor. */
async function linkUrl(token: string): Promise<string> {
  const origin = window.caPlanner?.isConnect ? (await api<{ server: string }>("/connect/state")).server : window.location.origin;
  return `${origin}/definir-senha#${token}`;
}

export default function UsersPage() {
  const { user: me } = useAuth();
  const isAdmin = me?.role === "ADMIN";
  const [users, setUsers] = useState<UserDto[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [link, setLink] = useState<IssuedLink | null>(null);
  const [form, setForm] = useState({ name: "", email: "", role: "USER" });
  const [busy, setBusy] = useState(false);
  const [resetting, setResetting] = useState<{ user: UserDto; current: string } | null>(null);
  const [removing, setRemoving] = useState<{ user: UserDto; typed: string } | null>(null);

  const load = useCallback(async () => {
    setUsers((await api<{ users: UserDto[] }>("/api/admin/users")).users);
  }, []);

  useEffect(() => {
    if (isAdmin) load().catch((e: Error) => setError(e.message));
  }, [isAdmin, load]);

  if (!isAdmin) return <p className="text-sm text-slate-500">Esta página é só para administradores.</p>;

  async function run(fn: () => Promise<unknown>) {
    setBusy(true);
    try {
      await fn();
      setError(null);
      await load();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const invite = (e: React.FormEvent) => {
    e.preventDefault();
    run(async () => {
      const r = await api<{ token: string }>("/api/admin/users", { method: "POST", body: JSON.stringify(form) });
      setLink({ name: form.name, url: await linkUrl(r.token), purpose: "INVITE" });
      setForm({ name: "", email: "", role: "USER" });
    });
  };

  const newLink = (u: UserDto, current?: string) =>
    run(async () => {
      const r = await api<{ token: string; purpose: "INVITE" | "RESET" }>(`/api/admin/users/${u.id}/link`, { method: "POST", body: JSON.stringify({ current }) });
      setLink({ name: u.name, url: await linkUrl(r.token), purpose: r.purpose });
      setResetting(null);
    });

  const patch = (u: UserDto, data: object) => run(() => api(`/api/admin/users/${u.id}`, { method: "PATCH", body: JSON.stringify(data) }));

  const toggle = (u: UserDto) => {
    if (u.status !== "DISABLED" && !window.confirm(`Desativar ${u.name}? A pessoa sai na hora e não entra mais. Os dados dela ficam guardados.`)) return;
    patch(u, { disabled: u.status !== "DISABLED" });
  };

  const remove = (e: React.FormEvent) => {
    e.preventDefault();
    if (!removing) return;
    run(async () => {
      await api(`/api/admin/users/${removing.user.id}`, { method: "DELETE", body: JSON.stringify({ confirmEmail: removing.typed }) });
      setRemoving(null);
    });
  };

  return (
    <div className="space-y-5">
      <header>
        <h1 className="text-2xl font-semibold tracking-tight">Usuários</h1>
        <p className="text-sm text-slate-500">Cada pessoa vê só as próprias finanças. Administradores cuidam das contas, não dos dados.</p>
      </header>
      <ErrorBox message={error} />

      {link && <LinkBox link={link} onClose={() => setLink(null)} />}

      {resetting && (
        <form
          className="card space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            newLink(resetting.user, resetting.current);
          }}
        >
          <h2 className="font-semibold">Link de senha para {resetting.user.name}</h2>
          <p className="text-sm">
            Quem abrir o link define uma senha nova e entra na conta desta pessoa. Gere só a pedido dela. A senha atual continua valendo até o link ser
            usado.
          </p>
          <Field
            label="A sua senha, para confirmar"
            type="password"
            name="current"
            autoComplete="current-password"
            autoFocus
            required
            value={resetting.current}
            onChange={(e) => setResetting({ ...resetting, current: e.target.value })}
          />
          <div className="flex gap-2">
            <button className="btn btn-primary" type="submit" disabled={busy}>
              Gerar link
            </button>
            <button className="btn" type="button" onClick={() => setResetting(null)}>
              Cancelar
            </button>
          </div>
        </form>
      )}

      {removing && (
        <form className="card space-y-3 border-rose-300" onSubmit={remove}>
          <h2 className="font-semibold text-rose-700">Apagar {removing.user.name}</h2>
          <p className="text-sm">
            Apaga a conta e todas as finanças desta pessoa: contas, transações, categorias e planejamento. Não dá para desfazer. Para só impedir o acesso,
            use Desativar.
          </p>
          <Field
            label={`Digite ${removing.user.email} para confirmar`}
            name="confirmEmail"
            autoComplete="off"
            autoFocus
            value={removing.typed}
            onChange={(e) => setRemoving({ ...removing, typed: e.target.value })}
          />
          <div className="flex gap-2">
            <button className="btn btn-danger" type="submit" disabled={busy || removing.typed.trim().toLowerCase() !== removing.user.email}>
              Apagar tudo
            </button>
            <button className="btn" type="button" onClick={() => setRemoving(null)}>
              Cancelar
            </button>
          </div>
        </form>
      )}

      <form className="card grid items-end gap-3 md:grid-cols-[1fr_1fr_auto_auto]" onSubmit={invite}>
        <Field label="Nome" name="name" required value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
        <Field label="E-mail" name="email" type="email" required value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />
        <label className="block text-sm">
          <span className="mb-1 block font-medium">Nível</span>
          <select className="input" value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value })}>
            <option value="USER">Usuário</option>
            <option value="ADMIN">Administrador</option>
          </select>
        </label>
        <button className="btn btn-primary" type="submit" disabled={busy}>
          Convidar
        </button>
      </form>

      <section className="card overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="text-left text-xs uppercase tracking-wide text-slate-500">
            <tr>
              <th className="py-2 pr-3">Pessoa</th>
              <th className="py-2 pr-3">Nível</th>
              <th className="py-2 pr-3">Situação</th>
              <th className="py-2 pr-3">Último uso</th>
              <th className="py-2" />
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {users.map((u) => (
              <tr key={u.id}>
                <td className="py-2 pr-3">
                  <div className="font-medium">
                    {u.name} {u.id === me?.id && <span className="text-xs font-normal text-slate-500">(você)</span>}
                  </div>
                  <div className="text-xs text-slate-500">{u.email}</div>
                </td>
                <td className="py-2 pr-3">
                  <select className="input py-1" aria-label={`Nível de ${u.name}`} value={u.role} disabled={busy} onChange={(e) => patch(u, { role: e.target.value })}>
                    <option value="USER">Usuário</option>
                    <option value="ADMIN">Administrador</option>
                  </select>
                </td>
                <td className="py-2 pr-3">
                  <span className={`badge ${STATUS[u.status].className}`}>{STATUS[u.status].label}</span>
                </td>
                <td className="py-2 pr-3 text-slate-500">{u.lastSeenAt ? new Date(u.lastSeenAt).toLocaleDateString("pt-BR") : "—"}</td>
                <td className="py-2">
                  <div className="flex justify-end gap-1">
                    {u.status !== "DISABLED" && (
                      <button className="btn btn-sm" disabled={busy} onClick={() => (u.status === "INVITED" ? newLink(u) : setResetting({ user: u, current: "" }))}>
                        {u.status === "INVITED" ? "Novo convite" : "Link de senha"}
                      </button>
                    )}
                    <button className="btn btn-sm" disabled={busy} onClick={() => toggle(u)}>
                      {u.status === "DISABLED" ? "Reativar" : "Desativar"}
                    </button>
                    <button className="btn btn-sm btn-danger" disabled={busy} onClick={() => setRemoving({ user: u, typed: "" })}>
                      Apagar
                    </button>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
    </div>
  );
}

function LinkBox({ link, onClose }: { link: IssuedLink; onClose: () => void }) {
  const [copied, setCopied] = useState(false);
  // Fora de https o navegador não deixa copiar por código; o campo selecionado resolve.
  const copy = () => navigator.clipboard?.writeText(link.url).then(() => setCopied(true), () => {});
  return (
    <div className="card space-y-2 border-sky-300 bg-sky-50">
      <div className="flex items-center justify-between gap-2">
        <h2 className="font-semibold">
          {link.purpose === "INVITE" ? "Convite" : "Link de senha"} de {link.name}
        </h2>
        <button className="btn btn-sm" onClick={onClose} aria-label="Fechar">
          ✕
        </button>
      </div>
      <p className="text-sm">
        Entregue este link só a essa pessoa. Ele aparece uma vez, funciona uma vez e vale por {link.purpose === "INVITE" ? "72 horas" : "1 hora"}.
      </p>
      <div className="flex gap-2">
        <input className="input flex-1 font-mono text-xs" readOnly aria-label="Link" value={link.url} onFocus={(e) => e.target.select()} />
        {typeof navigator !== "undefined" && navigator.clipboard && (
          <button className="btn" onClick={copy}>
            {copied ? "Copiado" : "Copiar"}
          </button>
        )}
      </div>
    </div>
  );
}
