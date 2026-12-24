"use client";

import { useState } from "react";
import { api } from "@ca-planner/core/client";
import { ErrorBox, Field } from "./FormBits";

export function LoginForm({ onSignedIn }: { onSignedIn: () => Promise<void> }) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api("/api/auth/login", { method: "POST", body: JSON.stringify({ email, password }) });
      await onSignedIn();
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  }

  return (
    <form className="card space-y-4" onSubmit={submit}>
      <h1 className="text-lg font-semibold">Entrar</h1>
      <ErrorBox message={error} />
      <Field label="E-mail" type="email" name="email" autoComplete="username" required autoFocus value={email} onChange={(e) => setEmail(e.target.value)} />
      <Field label="Senha" type="password" name="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} />
      <button className="btn btn-primary w-full justify-center" type="submit" disabled={busy}>
        {busy ? "Entrando…" : "Entrar"}
      </button>
      <p className="text-xs text-slate-500">Esqueceu a senha? Peça um link novo ao administrador.</p>
    </form>
  );
}
