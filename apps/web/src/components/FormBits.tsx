"use client";

import { useState, type InputHTMLAttributes } from "react";

export function Field({ label, hint, ...input }: { label: string; hint?: string } & InputHTMLAttributes<HTMLInputElement>) {
  return (
    <label className="block text-sm">
      <span className="mb-1 block font-medium">{label}</span>
      <input className="input w-full" {...input} />
      {hint && <span className="mt-1 block text-xs text-slate-500">{hint}</span>}
    </label>
  );
}

/** Um texto pronto para copiar. */
export function CopyField({ label, value }: { label: string; value: string }) {
  const [copied, setCopied] = useState<string | null>(null);
  // Fora de https o navegador não deixa copiar por código; o campo selecionado resolve.
  const copy = () => navigator.clipboard?.writeText(value).then(() => setCopied(value), () => {});
  return (
    <div className="flex gap-2">
      <input className="input flex-1 font-mono text-xs" readOnly aria-label={label} value={value} onFocus={(e) => e.target.select()} />
      {typeof navigator !== "undefined" && navigator.clipboard && (
        <button className="btn" type="button" onClick={copy}>
          {copied === value ? "Copiado" : "Copiar"}
        </button>
      )}
    </div>
  );
}

export function ErrorBox({ message }: { message: string | null }) {
  return message ? (
    <div role="alert" className="rounded-md border border-rose-200 bg-rose-50 p-3 text-sm text-rose-700">
      {message}
    </div>
  ) : null;
}
