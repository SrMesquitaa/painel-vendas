import { NextResponse } from "next/server";
import { config } from "@/lib/config";
import { getDados } from "@/lib/data";
import type { Lancamento } from "@/lib/data";

export const dynamic = "force-dynamic";
export const maxDuration = 30;

const MAX_CONTRATOS = 200;

type Item = Pick<Lancamento, "fonte" | "parcela" | "status" | "statusTexto" | "vendedor" | "supervisor" | "dataVenda" | "dataPgto" | "dataPrevista" | "valor">;

function chave(contrato: string) {
  return String(contrato || "").trim();
}

// Além da chave exata, agrupa também por valor numérico (sem zeros à esquerda),
// porque ainda não está confirmado se o "proposta" da plataforma vendas-form bate 1:1 com
// o "Contrato" daqui ou se precisa de normalização.
function chaveNumerica(contrato: string) {
  const n = Number(chave(contrato));
  return Number.isFinite(n) && String(contrato || "").trim() !== "" ? String(n) : null;
}

// Consulta, pro vendas-form: dado um lote de "proposta", devolve o status de pagamento
// já calculado aqui (painel-vendas) pra cada um, casando por "Contrato".
export async function POST(req: Request) {
  const token = (req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "");
  if (!config.vendasFormToken || token !== config.vendasFormToken) return NextResponse.json({ erro: "não autorizado" }, { status: 401 });

  const d = await req.json().catch(() => null);
  if (!Array.isArray(d?.contratos) || !d.contratos.every((c: unknown) => typeof c === "string")) {
    return NextResponse.json({ erro: "formato inválido: esperado { contratos: string[] }" }, { status: 400 });
  }
  if (d.contratos.length > MAX_CONTRATOS) {
    return NextResponse.json({ erro: `no máximo ${MAX_CONTRATOS} contratos por consulta` }, { status: 400 });
  }

  const pedidos: string[] = d.contratos;
  const { lancamentos, pimInfo, periciaInfo, mpeInfo, atualizadoEm } = await getDados();
  const todos = [...lancamentos, ...pimInfo, ...periciaInfo, ...(mpeInfo || [])];

  const porChaveExata = new Map<string, Item[]>();
  const porChaveNumerica = new Map<string, Item[]>();
  for (const l of todos) {
    const item: Item = {
      fonte: l.fonte,
      parcela: l.parcela,
      status: l.status,
      statusTexto: l.statusTexto,
      vendedor: l.vendedor,
      supervisor: l.supervisor,
      dataVenda: l.dataVenda,
      dataPgto: l.dataPgto,
      dataPrevista: l.dataPrevista,
      valor: l.valor,
    };
    const ke = chave(l.contrato);
    if (ke) {
      if (!porChaveExata.has(ke)) porChaveExata.set(ke, []);
      porChaveExata.get(ke)!.push(item);
    }
    const kn = chaveNumerica(l.contrato);
    if (kn) {
      if (!porChaveNumerica.has(kn)) porChaveNumerica.set(kn, []);
      porChaveNumerica.get(kn)!.push(item);
    }
  }

  const resultados: Record<string, { casouPor: "exata" | "numerica" | "nenhuma"; lancamentos: Item[] }> = {};
  for (const contrato of pedidos) {
    const ke = chave(contrato);
    const kn = chaveNumerica(contrato);
    if (porChaveExata.has(ke)) {
      resultados[contrato] = { casouPor: "exata", lancamentos: porChaveExata.get(ke)! };
    } else if (kn && porChaveNumerica.has(kn)) {
      resultados[contrato] = { casouPor: "numerica", lancamentos: porChaveNumerica.get(kn)! };
    } else {
      resultados[contrato] = { casouPor: "nenhuma", lancamentos: [] };
    }
  }

  return NextResponse.json({ atualizadoEm, resultados });
}
