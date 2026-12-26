"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useAuth } from "./AuthGate";
import { hasAssistants } from "./server-origin";

type Show = "signed-in" | "admin" | "assistants";

interface Item {
  href: string;
  label: string;
  children?: Array<{ href: string; label: string; show?: Show }>;
}

const ITEMS: Item[] = [
  { href: "/", label: "Visão geral" },
  { href: "/transacoes", label: "Transações" },
  { href: "/planejamento", label: "Planejamento" },
  { href: "/fluxo-de-caixa", label: "Fluxo de caixa" },
  {
    href: "/configuracoes",
    label: "Configurações",
    children: [
      { href: "/configuracoes/categorias", label: "Categorias" },
      { href: "/configuracoes/conexoes", label: "Conexões" },
      { href: "/configuracoes/assistentes", label: "Assistentes de IA", show: "assistants" },
      { href: "/configuracoes/conta", label: "Minha conta", show: "signed-in" },
      { href: "/configuracoes/usuarios", label: "Usuários", show: "admin" },
    ],
  },
];

export function Nav() {
  const pathname = usePathname();
  const { user } = useAuth();
  const visible = (show?: Show) => !show || (show === "assistants" ? hasAssistants() : show === "admin" ? user?.role === "ADMIN" : Boolean(user));
  // Quem tem subitens só acende no próprio caminho: o destaque fica com o subitem aberto.
  const isActive = (href: string, exact: boolean) => (exact || href === "/" ? pathname === href : pathname.startsWith(href));

  return (
    <nav className="flex flex-col gap-0.5 px-3">
      {ITEMS.map((it) => (
        <div key={it.href} className="flex flex-col gap-0.5">
          <NavLink href={it.href} label={it.label} active={isActive(it.href, Boolean(it.children))} />
          {it.children?.filter((child) => visible(child.show)).map((child) => (
            <NavLink key={child.href} href={child.href} label={child.label} active={isActive(child.href, false)} nested />
          ))}
        </div>
      ))}
    </nav>
  );
}

function NavLink({ href, label, active, nested }: { href: string; label: string; active: boolean; nested?: boolean }) {
  return (
    <Link
      href={href}
      className={`rounded-md py-2 text-sm transition ${nested ? "ml-3 border-l border-slate-200 pl-4 pr-3" : "px-3 font-medium"} ${
        active ? "bg-sky-50 text-sky-700" : "text-slate-600 hover:bg-slate-100 hover:text-slate-900"
      }`}
    >
      {label}
    </Link>
  );
}
