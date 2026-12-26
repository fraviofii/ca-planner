"use client";

import { useCallback, useEffect, useState } from "react";
import { api, type AssistantKeyDto, type AssistantsResponse } from "@ca-planner/core/client";
import { useAuth } from "@/components/AuthGate";
import { CopyField, ErrorBox, Field } from "@/components/FormBits";
import { hasAssistants, serverOrigin } from "@/components/server-origin";

const DAY = 86_400_000;
const WARN_DAYS = 14;
const EXTENSION = "https://github.com/fraviofii/ca-planner/releases/latest/download/CA-Planner.mcpb";
const date = (iso: string) => new Date(iso).toLocaleDateString("pt-BR");
const when = (iso: string) => new Date(iso).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" });

export default function AssistantsPage() {
  const { user } = useAuth();
  const [data, setData] = useState<AssistantsResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [form, setForm] = useState({ name: "", days: 90 });
  const [created, setCreated] = useState<{ name: string; token: string; server: string } | null>(null);

  const load = useCallback(async () => setData(await api<AssistantsResponse>("/api/assistants")), []);
  useEffect(() => {
    if (hasAssistants()) load().catch((e: Error) => setError(e.message));
  }, [load]);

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

  if (!hasAssistants()) return <p className="text-sm text-slate-500">O app autônomo ainda não atende assistentes de IA.</p>;

  // Sem login há uma pessoa só, e é ela quem decide.
  const canSwitch = !user || user.role === "ADMIN";

  const toggle = () => {
    if (data?.enabled && !window.confirm(`Desligar o acesso de assistentes${user ? " para todas as pessoas" : ""}? As conexões param na hora e voltam se você ligar de novo.`)) return;
    run(() => api("/api/assistants/enabled", { method: "PUT", body: JSON.stringify({ enabled: !data?.enabled }) }));
  };

  const create = (e: React.FormEvent) => {
    e.preventDefault();
    run(async () => {
      const server = await serverOrigin();
      const { key } = await api<{ key: string }>("/api/assistants", { method: "POST", body: JSON.stringify(form) });
      setCreated({ name: form.name, token: key, server });
      setForm({ ...form, name: "" });
    });
  };

  const revoke = (k: AssistantKeyDto) => {
    if (!window.confirm(`Revogar ${k.name}? O assistente perde o acesso na hora.`)) return;
    run(() => api(`/api/assistants?id=${encodeURIComponent(k.id)}`, { method: "DELETE" }));
  };

  return (
    <div className="space-y-5">
      <header>
        <h1 className="text-2xl font-semibold tracking-tight">Assistentes de IA</h1>
        <p className="text-sm text-slate-500">Deixe o Claude, ou outro assistente que fale MCP, consultar as suas finanças. Só para leitura.</p>
      </header>
      <ErrorBox message={error} />

      {data && (
        <section className="card flex items-center justify-between gap-3">
          <div>
            <h2 className="font-semibold">
              Acesso de assistentes{" "}
              <span className={`badge ${data.enabled ? "bg-emerald-50 text-emerald-700" : "bg-slate-100 text-slate-600"}`}>{data.enabled ? "Ligado" : "Desligado"}</span>
            </h2>
            <p className="text-sm text-slate-500">
              {!canSwitch
                ? "Um administrador liga ou desliga para todo o servidor."
                : user
                  ? "Vale para todo o servidor. Cada pessoa conecta os próprios assistentes, e você não ganha acesso às finanças de ninguém."
                  : "Desligar suspende todas as conexões."}
            </p>
          </div>
          {canSwitch && (
            <button className={`btn ${data.enabled ? "" : "btn-primary"}`} disabled={busy} onClick={toggle}>
              {data.enabled ? "Desligar" : "Ligar"}
            </button>
          )}
        </section>
      )}

      <section className="card space-y-2 border-amber-300 bg-amber-50 text-sm">
        <h2 className="font-semibold">Antes de conectar</h2>
        <ul className="list-disc space-y-1 pl-5">
          <li>O que o assistente lê vai para a empresa que o opera: saldos, lançamentos, com quem você negocia, notas e planejamento.</li>
          <li>
            Descrições de lançamentos são escritas por outras pessoas e podem tentar enganar o assistente. Evite usar a mesma conversa com ferramentas que enviam e-mail ou
            acessam a internet.
          </li>
          <li>A chave abre as suas finanças para quem a tiver. Guarde-a como uma senha.</li>
        </ul>
      </section>

      {created && <Created {...created} onClose={() => setCreated(null)} />}

      {data?.enabled && (
        <form className="card grid items-end gap-3 md:grid-cols-[1fr_auto_auto]" onSubmit={create}>
          <Field label="Nome da conexão" name="name" required maxLength={60} placeholder="Claude Desktop no notebook" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
          <label className="block text-sm">
            <span className="mb-1 block font-medium">Validade</span>
            <select className="input" value={form.days} onChange={(e) => setForm({ ...form, days: Number(e.target.value) })}>
              {data.days.map((d) => (
                <option key={d} value={d}>
                  {d} dias
                </option>
              ))}
            </select>
          </label>
          <button className="btn btn-primary" type="submit" disabled={busy}>
            Criar chave
          </button>
        </form>
      )}

      {data && data.keys.length > 0 && (
        <section className="card">
          <h2 className="mb-2 font-semibold">Conexões</h2>
          <ul className="divide-y divide-slate-100 text-sm">
            {data.keys.map((k) => (
              <li key={k.id} className="flex items-center gap-2 py-2">
                <div className="min-w-0 flex-1">
                  <div className="truncate font-medium">{k.name}</div>
                  <div className="text-xs text-slate-500">
                    Só leitura · criada em {date(k.createdAt)} · {k.lastUsedAt ? `último uso ${when(k.lastUsedAt)}` : "nunca usada"}
                  </div>
                </div>
                <Expiry iso={k.expiresAt} />
                <button className="btn btn-sm btn-danger" disabled={busy} onClick={() => revoke(k)}>
                  Revogar
                </button>
              </li>
            ))}
          </ul>
          {user && <p className="mt-2 text-xs text-slate-500">Trocar a senha revoga todas.</p>}
        </section>
      )}
    </div>
  );
}

function Expiry({ iso }: { iso: string }) {
  const days = Math.ceil((Date.parse(iso) - Date.now()) / DAY);
  if (days <= 0) return <span className="badge bg-rose-50 text-rose-700">Venceu em {date(iso)}</span>;
  if (days <= WARN_DAYS) return <span className="badge bg-amber-50 text-amber-700">Vence em {days} dia(s)</span>;
  return <span className="badge bg-slate-100 text-slate-600">Vale até {date(iso)}</span>;
}

/** `key` é um nome reservado do React, daí `token`. */
function Created({ name, token, server, onClose }: { name: string; token: string; server: string; onClose: () => void }) {
  return (
    <section className="card space-y-3 border-sky-300 bg-sky-50 text-sm">
      <div className="flex items-center justify-between gap-2">
        <h2 className="font-semibold">Chave de {name}</h2>
        <button className="btn btn-sm" onClick={onClose}>
          Já guardei
        </button>
      </div>
      <p>Ela só aparece agora. Se perder, revogue e crie outra.</p>
      <CopyField label="Chave" value={token} />
      <h3 className="font-semibold">Claude Desktop</h3>
      <ol className="list-decimal space-y-1 pl-5">
        <li>
          Baixe a{" "}
          <a className="text-sky-700 hover:underline" href={EXTENSION} target="_blank" rel="noreferrer">
            extensão do CA Planner
          </a>{" "}
          no computador onde ele está. Serve para Windows, macOS e Linux.
        </li>
        <li>No Claude Desktop, abra Configurações › Extensões › Configurações avançadas › Instalar extensão e escolha o arquivo.</li>
        <li>Preencha a chave acima e este endereço:</li>
      </ol>
      <CopyField label="Endereço do servidor" value={server} />

      <h3 className="font-semibold">Claude Code</h3>
      <p>Rode num terminal do computador onde ele está:</p>
      <CopyField label="Comando do Claude Code" value={`claude mcp add --scope user --transport http ca-planner ${server}/api/mcp --header "Authorization: Bearer ${token}"`} />

      <p>
        Outro assistente que fale MCP por HTTP: endereço <code className="font-mono text-xs">{server}/api/mcp</code>, cabeçalho{" "}
        <code className="font-mono text-xs">Authorization: Bearer</code> e a chave.
      </p>
    </section>
  );
}
