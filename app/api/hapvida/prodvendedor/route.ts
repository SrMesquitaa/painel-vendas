import { NextResponse } from "next/server";
import { config } from "@/lib/config";
import { clearRange, garantirAba, garantirLinhas, updateRange } from "@/lib/sheets";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

// Recebe do robô o Relatório de Produção por Vendedor (Plano Individual e Plano Empresa) de todas as praças
// e grava, como veio, na aba "Prod Vendedor" do Acessos Painel (apaga a coleta anterior).
const ABA = "Prod Vendedor";

export async function POST(req: Request) {
  const token = (req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "");
  if (!config.hapvidaToken || token !== config.hapvidaToken) return NextResponse.json({ erro: "não autorizado" }, { status: 401 });
  const d = await req.json();
  if (!Array.isArray(d?.linhas)) return NextResponse.json({ erro: "formato inválido" }, { status: 400 });
  try {
    const largura = Math.max(12, ...d.linhas.map((l: unknown[]) => l.length));
    const pad = (l: unknown[]) => Array.from({ length: largura }, (_, i) => String(l[i] ?? ""));
    const cab = pad([`Período ${d.inicio} a ${d.fim}`, `Coletado em ${new Date(d.coletadoEm || Date.now()).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo" })}`, JSON.stringify(d.pracas || [])]);
    const linhas = [cab, ...d.linhas.map(pad)];
    await garantirAba(config.acessosSheetId, ABA);
    await clearRange(config.acessosSheetId, `'${ABA}'!A:Z`);
    await garantirLinhas(config.acessosSheetId, ABA, linhas.length + 1);
    const col = String.fromCharCode(64 + Math.min(26, largura));
    for (let i = 0; i < linhas.length; i += 5000)
      await updateRange(config.acessosSheetId, `'${ABA}'!A${i + 1}:${col}${Math.min(linhas.length, i + 5000)}`, linhas.slice(i, i + 5000).map((l) => l.slice(0, 26)));
    return NextResponse.json({ ok: true, linhas: d.linhas.length });
  } catch (e) {
    console.error("Falha gravando produção por vendedor:", e);
    return NextResponse.json({ erro: String(e) }, { status: 500 });
  }
}
