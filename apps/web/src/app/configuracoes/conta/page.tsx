"use client";

import { useCallback, useEffect, useState } from "react";
import { api, type SessionDto } from "@ca-planner/core/client";
import { useAuth } from "@/components/AuthGate";
import { ErrorBox, Field } from "@/components/FormBits";

const when = (iso: string) => new Date(iso).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" });

/** "Firefox · Linux", a partir do que o navegador diz de si. */
function device(agent: string | null): string {
  if (!agent) return "Aparelho desconhecido";
  const find = (options: Array<[RegExp, string]>) => options.find(([re]) => re.test(agent))?.[1];
  const browser = find([[/CAPlannerConnect\//, "CA Planner Connect"], [/Edg\//, "Edge"], [/OPR\//, "Opera"], [/Electron\//, "CA Planner"], [/Firefox\//, "Firefox"], [/Chrome\//, "Chrome"], [/Safari\//, "Safari"]]);
  const system = find([[/iPhone|iPad/, "iOS"], [/Android/, "Android"], [/Windows/, "Windows"], [/Mac OS/, "macOS"], [/Linux/, "Linux"]]);
  return [browser, system].filter(Boolean).join(" · ") || agent.slice(0, 60);
}

export default function AccountPage() {
  const { user } = useAuth();
  const [sessions, setSessions] = useState<SessionDto[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const [busy, setBusy] = useState(false);
  const [form, setForm] = useState({ current: "", password: "", repeat: "" });

  const load = useCallback(async () => {
    const r = await api<{ sessions: SessionDto[] }>("/api/auth/sessions");
    setSessions(r.sessions);
  }, []);

  useEffect(() => {
    if (user) load().catch((e: Error) => setError(e.message));
  }, [user, load]);

  if (!user) return <p className="text-sm text-slate-500">O app de desktop não usa login.</p>;

  async function changePassword(e: React.FormEvent) {
    e.preventDefault();
    setDone(false);
    if (form.password !== form.repeat) return setError("As duas senhas não são iguais.");
    setBusy(true);
    try {
      await api("/api/auth/password", { method: "PUT", body: JSON.stringify({ current: form.current, password: form.password }) });
      setForm({ current: "", password: "", repeat: "" });
      setError(null);
      setDone(true);
      await load();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function end(query: string) {
    try {
      await api(`/api/auth/sessions${query}`, { method: "DELETE" });
      setError(null);
      await load();
    } catch (err) {
      setError((err as Error).message);
    }
  }

  const field = (name: keyof typeof form) => ({
    name,
    type: "password",
    required: true,
    value: form[name],
    onChange: (e: React.ChangeEvent<HTMLInputElement>) => setForm((f) => ({ ...f, [name]: e.target.value })),
  });

  return (
    <div className="space-y-5">
      <header>
        <h1 className="text-2xl font-semibold tracking-tight">Minha conta</h1>
        <p className="text-sm text-slate-500">
          {user.name} · {user.email} · {user.role === "ADMIN" ? "Administrador" : "Usuário"}
        </p>
      </header>
      <ErrorBox message={error} />

      <div className="grid gap-4 lg:grid-cols-2">
        <form className="card space-y-3" onSubmit={changePassword}>
          <h2 className="font-semibold">Trocar a senha</h2>
          <Field label="Senha atual" autoComplete="current-password" {...field("current")} />
          <Field label="Senha nova" autoComplete="new-password" minLength={12} hint="Pelo menos 12 caracteres." {...field("password")} />
          <Field label="Repita a senha nova" autoComplete="new-password" {...field("repeat")} />
          <button className="btn btn-primary" type="submit" disabled={busy}>
            Trocar a senha
          </button>
          {done && <p className="text-sm text-emerald-700">Senha trocada. As outras sessões foram encerradas e as conexões de assistentes de IA, revogadas.</p>}
        </form>

        <section className="card">
          <div className="mb-2 flex items-center justify-between gap-2">
            <h2 className="font-semibold">Onde você está conectado</h2>
            {sessions.length > 1 && (
              <button className="btn btn-sm btn-danger" onClick={() => end("")}>
                Encerrar as outras
              </button>
            )}
          </div>
          <ul className="divide-y divide-slate-100 text-sm">
            {sessions.map((s) => (
              <li key={s.id} className="flex items-center gap-2 py-2">
                <div className="min-w-0 flex-1">
                  <div className="truncate" title={s.userAgent ?? undefined}>
                    {device(s.userAgent)}
                  </div>
                  <div className="text-xs text-slate-500">
                    Entrou em {when(s.createdAt)} · último uso {when(s.lastSeenAt)}
                  </div>
                </div>
                {s.current ? (
                  <span className="badge bg-emerald-50 text-emerald-700">Esta</span>
                ) : (
                  <button className="btn btn-sm" onClick={() => end(`?id=${encodeURIComponent(s.id)}`)}>
                    Encerrar
                  </button>
                )}
              </li>
            ))}
          </ul>
        </section>
      </div>
    </div>
  );
}
