"use client";

import { useEffect, useState } from "react";
import { api } from "@ca-planner/core/client";
import { ErrorBox, Field } from "@/components/FormBits";

type LinkInfo = { purpose: "INVITE" | "RESET" | "SETUP"; name: string | null; email: string | null };

const TITLES = { INVITE: "Criar sua senha", RESET: "Trocar a senha", SETUP: "Criar o administrador" } as const;

/** O token vem depois do #, que o navegador nunca envia ao servidor. */
export default function SetPasswordPage() {
  const [token, setToken] = useState("");
  const [link, setLink] = useState<LinkInfo | null>(null);
  const [form, setForm] = useState({ name: "", email: "", password: "", repeat: "" });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const read = () => {
      const value = window.location.hash.slice(1);
      setToken(value);
      setLink(null);
      setError(null);
      api<LinkInfo>("/api/auth/link/check", { method: "POST", body: JSON.stringify({ token: value }) })
        .then(setLink)
        .catch((e: Error) => setError(e.message));
    };
    read();
    window.addEventListener("hashchange", read);
    return () => window.removeEventListener("hashchange", read);
  }, []);

  const field = (name: keyof typeof form) => ({
    name,
    value: form[name],
    required: true,
    onChange: (e: React.ChangeEvent<HTMLInputElement>) => setForm((f) => ({ ...f, [name]: e.target.value })),
  });

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (form.password !== form.repeat) return setError("As duas senhas não são iguais.");
    setBusy(true);
    setError(null);
    try {
      await api("/api/auth/link", { method: "POST", body: JSON.stringify({ token, name: form.name, email: form.email, password: form.password }) });
      window.location.replace("/"); // carrega de novo, já com a sessão, e tira o link do histórico
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  }

  if (!link) {
    return (
      <div className="card space-y-3 text-sm">
        {error ? <ErrorBox message={error} /> : <p>Conferindo o link…</p>}
        {error && (
          <a className="btn" href="/">
            Ir para o CA Planner
          </a>
        )}
      </div>
    );
  }

  return (
    <form className="card space-y-4" onSubmit={submit}>
      <h1 className="text-lg font-semibold">{TITLES[link.purpose]}</h1>
      <ErrorBox message={error} />
      {link.purpose === "SETUP" ? (
        <>
          <Field label="Nome" autoComplete="name" autoFocus {...field("name")} />
          <Field label="E-mail" type="email" autoComplete="username" {...field("email")} />
        </>
      ) : (
        <>
          <p className="text-sm text-slate-600">
            {link.name}, esta senha é da conta <strong>{link.email}</strong>.
          </p>
          {/* Para o gerenciador de senhas saber de quem é. */}
          <input type="email" autoComplete="username" value={link.email ?? ""} readOnly hidden />
        </>
      )}
      <Field label="Senha" type="password" autoComplete="new-password" minLength={12} hint="Pelo menos 12 caracteres." {...field("password")} />
      <Field label="Repita a senha" type="password" autoComplete="new-password" {...field("repeat")} />
      <button className="btn btn-primary w-full justify-center" type="submit" disabled={busy}>
        {busy ? "Salvando…" : "Salvar e entrar"}
      </button>
    </form>
  );
}
