"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { usePathname } from "next/navigation";
import { api, SIGNED_OUT, type MeDto } from "@ca-planner/core/client";
import { LoginForm } from "./LoginForm";
import { Nav } from "./Nav";

interface Auth {
  /** null no app de desktop, que não tem login. */
  user: MeDto | null;
  signOut: () => Promise<void>;
}

const AuthContext = createContext<Auth>({ user: null, signOut: async () => {} });
export const useAuth = () => useContext(AuthContext);

type State = { kind: "loading" } | { kind: "error"; message: string } | { kind: "ready"; mode: "local" | "server"; user: MeDto | null };

/**
 * Decide o que aparece: o app, ou o login no lugar dele. O endereço não muda, então quem
 * entra cai na página que tinha pedido. Isto é só apresentação: quem protege os dados é a API.
 */
export function AuthGate({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const [state, setState] = useState<State>({ kind: "loading" });

  const load = useCallback(async () => {
    try {
      const me = await api<{ mode: "local" | "server"; user: MeDto | null }>("/api/auth/me");
      setState({ kind: "ready", ...me });
    } catch (e) {
      setState({ kind: "error", message: (e as Error).message });
    }
  }, []);

  useEffect(() => {
    load();
    const signedOut = () => setState((s) => (s.kind === "ready" && s.mode === "server" && s.user ? { ...s, user: null } : s));
    window.addEventListener(SIGNED_OUT, signedOut);
    return () => window.removeEventListener(SIGNED_OUT, signedOut);
  }, [load]);

  const user = state.kind === "ready" ? state.user : null;
  const auth = useMemo<Auth>(
    () => ({
      user,
      signOut: async () => {
        await api("/api/auth/logout", { method: "POST" });
        setState({ kind: "ready", mode: "server", user: null });
      },
    }),
    [user],
  );

  // A página do link funciona com ou sem sessão, e não mostra o menu.
  if (pathname === "/definir-senha") return <Centered>{children}</Centered>;
  if (state.kind === "loading") return null;
  if (state.kind === "error") {
    return (
      <Centered>
        <div className="card space-y-3 text-sm">
          <p>{state.message}</p>
          <div className="flex items-center gap-4">
            <button className="btn btn-primary" onClick={load}>
              Tentar de novo
            </button>
            <ChangeServer />
          </div>
        </div>
      </Centered>
    );
  }
  if (state.mode === "server" && !user) {
    return (
      <Centered>
        <LoginForm onSignedIn={load} />
        <div className="mt-3">
          <ChangeServer />
        </div>
      </Centered>
    );
  }

  return (
    <AuthContext.Provider value={auth}>
      {/* A chave descarta tudo que estava na tela quando muda a pessoa. */}
      <div key={user?.id ?? "local"} className="flex min-h-screen">
        <aside className="flex w-56 shrink-0 flex-col border-r border-slate-200 bg-white">
          <Brand />
          <Nav />
          {user && <SignedInAs user={user} signOut={auth.signOut} />}
        </aside>
        <main className="min-w-0 flex-1 px-8 py-6">{children}</main>
      </div>
    </AuthContext.Provider>
  );
}

function SignedInAs({ user, signOut }: { user: MeDto; signOut: () => Promise<void> }) {
  const [error, setError] = useState<string | null>(null);
  return (
    <div className="mt-6 border-t border-slate-200 px-5 py-4 text-sm">
      <div className="truncate font-medium">{user.name}</div>
      <div className="truncate text-xs text-slate-500">{user.email}</div>
      <button className="btn btn-sm mt-2" onClick={() => signOut().catch((e: Error) => setError(e.message))}>
        Sair
      </button>
      {error && <p className="mt-1 text-xs text-rose-700">{error}</p>}
    </div>
  );
}

/** Só no CA Planner Connect; a página é do próprio app, por isso um link comum. */
function ChangeServer() {
  return window.caPlanner?.isConnect ? (
    <a className="text-sm text-sky-700 hover:underline" href="/connect/">
      Trocar de servidor
    </a>
  ) : null;
}

function Brand() {
  return (
    <div className="px-5 py-5">
      <div className="text-lg font-semibold tracking-tight">CA Planner</div>
      <div className="text-xs text-slate-500">finanças pessoais</div>
    </div>
  );
}

function Centered({ children }: { children: React.ReactNode }) {
  return (
    <main className="flex min-h-screen flex-col items-center justify-center p-4">
      <Brand />
      <div className="w-full max-w-sm">{children}</div>
    </main>
  );
}
