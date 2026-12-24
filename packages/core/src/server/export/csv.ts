/**
 * CSV para abrir no Excel em português: separador ";", decimal com vírgula e BOM
 * UTF-8 na frente — sem o BOM o Excel estraga os acentos.
 */

import { formatDay } from "../../dates";
import type { ExportData } from "./rows";

const COLUMNS = ["Data", "Conta", "Banco", "Descrição", "Contraparte", "Grupo", "Categoria", "Valor", "Transferência", "Situação", "Notas"];

export function buildCsv(data: ExportData): Buffer {
  const lines = [COLUMNS.map(cell).join(";")];
  for (const r of data.rows) {
    lines.push(
      [
        formatDay(r.day),
        text(r.accountName),
        text(r.bankName),
        text(r.description),
        text(r.counterparty),
        text(r.groupName),
        text(r.categoryName),
        decimal(r.amountCents),
        r.isTransfer ? "sim" : "não",
        text(r.status),
        text(r.notes),
      ]
        .map(cell)
        .join(";"),
    );
  }
  return Buffer.from(`\uFEFF${lines.join("\r\n")}\r\n`, "utf8");
}

/** Centavos → "-1234,56" (sem separador de milhar, que o Excel não espera no valor). */
function decimal(cents: number): string {
  return (cents / 100).toFixed(2).replace(".", ",");
}

/**
 * O texto vem de fora (quem manda um Pix escolhe a descrição), e o Excel executa como
 * fórmula o que começa com um destes sinais. O apóstrofo faz dele um texto.
 */
function text(value: string | null): string {
  const v = (value ?? "").trim();
  return /^[=+\-@]/.test(v) ? `'${v}` : v;
}

function cell(value: string): string {
  const v = value.replace(/\r\n|\r|\n/g, " ").trim();
  return /[";]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;
}
