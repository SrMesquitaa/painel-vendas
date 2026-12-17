import { codigoPraca } from "./pracas";
import type { Lancamento, StatusKey, FonteKey } from "./data";
import { norm, STATUS, FONTES, apelidar } from "./data";
import type { Sessao } from "./auth";
import { mascarar } from "./fake";

export type Filtros = {
  fonte: FonteKey[]; // origem (várias); na URL: "origem" (o antigo "fonte" ainda vale)
  periodo: string[]; // vários marcados = qualquer um deles: "yyyy-mm" | "3m" | "6m" | "12m" | "todos"
  supervisor: string[]; // vários marcados = qualquer um deles; vazio = todos
  vendedor: string[];
  praca: string[]; // código da praça (ou o nome, se não for conhecida)
  status: StatusKey[];
  q: string;
  pagina: number;
};

/** Chave da praça de um lançamento (pela FILIAL): o código conhecido ou o próprio nome. */
export const chavePraca = (filial: string) => codigoPraca(filial) || norm(filial);

/** Valores de um filtro de várias opções (?sup=A&sup=B). */
export const multi = (v: string | string[] | undefined) => (Array.isArray(v) ? v : v ? [v] : []).map((x) => x.trim()).filter(Boolean);
/** Só o primeiro valor de cada parâmetro (filtros de uma opção só). */
export const um = (sp: Record<string, string | string[] | undefined>) =>
  Object.fromEntries(Object.entries(sp).map(([k, v]) => [k, Array.isArray(v) ? v[0] : v])) as Record<string, string | undefined>;
/** Monta o link de uma tela com os filtros (listas viram parâmetros repetidos; vazio e página 1 ficam de fora). */
export function montarLink(rota: string, valores: Record<string, string | number | string[] | undefined>) {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(valores))
    for (const x of Array.isArray(v) ? v : [v]) if (x !== undefined && x !== "" && !(k === "pagina" && String(x) === "1")) p.append(k, String(x));
  return p.size ? `${rota}?${p}` : rota;
}

export function lerFiltros(sp: Record<string, string | string[] | undefined>, mesPadrao: string): Filtros {
  const s = (k: string) => (Array.isArray(sp[k]) ? sp[k]![0] : sp[k]) || "";
  return {
    fonte: [...new Set([...multi(sp.origem), ...multi(sp.fonte)])].filter((x): x is FonteKey => x in FONTES),
    periodo: multi(sp.periodo).length ? multi(sp.periodo) : [mesPadrao],
    supervisor: multi(sp.supervisor).map(norm),
    vendedor: multi(sp.vendedor),
    praca: multi(sp.praca),
    status: multi(sp.status).filter((x): x is StatusKey => x in STATUS),
    q: s("q").trim(),
    pagina: Math.max(1, Number(s("pagina")) || 1),
  };
}

/** Valor do estorno: só master e cobrança veem. É o que a Hapvida cobra da empresa (muitas vezes maior que a
 *  comissão do vendedor, que recebe 50%), então para os outros o estorno aparece sem valor. */
export const verValorEstorno = (s: Sessao) => s.perfil === "master" || s.perfil === "cobranca";

/** O que o usuário pode ver: master vê tudo; supervisor só os seus. */
export function visiveis(todos: Lancamento[], s: Sessao) {
  const r = filtrarVisiveis(todos, s);
  return verValorEstorno(s) ? r : r.map((l) => (l.status === "estorno" ? { ...l, valor: 0, valorBase: 0, valorPago: 0 } : l));
}
function filtrarVisiveis(todos: Lancamento[], s: Sessao): Lancamento[] {
  if (s.semEstorno) return filtrarVisiveis(todos.filter((l) => l.status !== "estorno"), { ...s, semEstorno: false });
  if (s.soParcela1) return filtrarVisiveis(todos.filter((l) => !(parseInt(l.parcela, 10) > 1)), { ...s, soParcela1: false });
  if (s.perfil === "master") return todos;
  if (s.perfil === "vendedor") return dele(todos, s).filter((l) => l.fonte !== "vit_pim" && l.fonte !== "vit_ind");
  const meus = new Set(s.supervisores.map(apelidar));
  // supervisores não veem o vitalício (PIM e Individual)
  return naEquipe(todos, s, meus).filter((l) => l.fonte !== "vit_pim" && l.fonte !== "vit_ind");
}

/** Equipe do login (pelos supervisores dele), com o ajuste da aba "Ajuste de equipe":
 *  vendedor TIRAR some; vendedor INCLUIR aparece, já com o supervisor deste login. */
export function naEquipe<T extends { supervisor: string; vendedor?: string }>(todos: T[], s: Sessao, meus: Set<string>): T[] {
  const tirar = new Set(s.tirarVend || []);
  const incluir = new Set(s.incluirVend || []);
  if (!tirar.size && !incluir.size) return todos.filter((l) => meus.has(l.supervisor));
  const sup = [...meus][0] || "";
  const out: T[] = [];
  for (const l of todos) {
    const v = norm(l.vendedor || "");
    if (tirar.has(v)) continue;
    if (meus.has(l.supervisor)) out.push(l);
    else if (incluir.has(v)) out.push({ ...l, supervisor: sup });
  }
  return out;
}

/** Mesma regra para as outras telas (confirmação, inadimplência): só os supervisores do usuário. */
export function daEquipe<T extends { supervisor: string; codVendedor?: string; vendedor?: string }>(todos: T[], s: Sessao): T[] {
  if (s.perfil === "master" || s.perfil === "cobranca") return todos; // cobrança vê todas as equipes
  if (s.perfil === "vendedor") return dele(todos, s);
  const meus = new Set(s.supervisores.map(apelidar));
  return naEquipe(todos, s, meus);
}

/** Vendedor: só o que é dele — pelo código de vendedor OU pelo nome.
 *  (nas planilhas de SP o CD VENDEDOR é o código da equipe, compartilhado; lá quem identifica é o nome) */
function dele<T extends { codVendedor?: string; vendedor?: string; contrato?: string }>(todos: T[], s: Sessao): T[] {
  const cods = new Set((s.codigos || []).map((c) => c.trim()));
  const nomes = new Set(s.nomesVend || []);
  if (!cods.size && !nomes.size) return [];
  const oc = s.ocultar || [];
  // aba "Ocultar lançamento": o mesmo contrato ou o usuário dele (3010X374868 / 3010X374868009)
  const oculto = (c: string) => !!c && oc.some((o) => c === o || (o.length >= 9 && (c.startsWith(o) || o.startsWith(c)) && Math.abs(c.length - o.length) <= 3));
  const r = todos.filter((l) => {
    if (oc.length && oculto(String(l.contrato || "").trim().toUpperCase())) return false;
    const c = String(l.codVendedor || "").trim();
    return (!!c && cods.has(c)) || (!!l.vendedor && nomes.has(norm(l.vendedor)));
  });
  return s.demo ? r.map((l) => mascarar(l)) : r;
}

export function mesesAtras(n: number) {
  const d = new Date();
  d.setDate(1);
  d.setMonth(d.getMonth() - (n - 1));
  return d.toISOString().slice(0, 7);
}

/** Períodos marcados (vários = qualquer um deles): meses "yyyy-mm", "3m"/"6m"/"12m" ou "todos". */
export function filtrarPeriodo<T extends { mes: string }>(lista: T[], periodo: string | string[]): T[] {
  const ps = Array.isArray(periodo) ? periodo : [periodo];
  if (!ps.length || ps.includes("todos")) return lista;
  const ultimos = ps.filter((p) => p === "3m" || p === "6m" || p === "12m").map((p) => Number(p.replace("m", "")));
  const ini = ultimos.length ? mesesAtras(Math.max(...ultimos)) : "";
  const meses = new Set(ps);
  return lista.filter((l) => (ini && l.mes >= ini) || meses.has(l.mes));
}

export function aplicar(lista: Lancamento[], f: Filtros, ignorar: (keyof Filtros)[] = []) {
  const usa = (k: keyof Filtros) => !ignorar.includes(k);
  let r = lista;
  if (usa("fonte") && f.fonte.length) r = r.filter((l) => f.fonte.includes(l.fonte));
  if (usa("periodo")) r = filtrarPeriodo(r, f.periodo);
  if (usa("supervisor") && f.supervisor.length) r = r.filter((l) => f.supervisor.includes(l.supervisor));
  if (usa("vendedor") && f.vendedor.length) r = r.filter((l) => f.vendedor.includes(l.vendedor));
  if (usa("praca") && f.praca.length) r = r.filter((l) => f.praca.includes(chavePraca(l.filial)));
  if (usa("status") && f.status.length) r = r.filter((l) => f.status.some((s) => temStatus(l, s)));
  if (usa("q") && f.q) {
    const q = norm(f.q);
    const qd = f.q.replace(/\D/g, "");
    r = r.filter(
      (l) =>
        norm(l.cliente).includes(q) ||
        norm(l.contrato).includes(q) ||
        norm(l.vendedor).includes(q) ||
        norm(l.empresa).includes(q) ||
        (qd.length >= 4 && l.cpf.replace(/\D/g, "").includes(qd)),
    );
  }
  return r;
}

export type Resumo = {
  qtd: number;
  valor: number;
  valorPago: number;
  porStatus: Record<StatusKey, { qtd: number; valor: number }>;
};

/** PIM SP: a titular cuja empresa tem beneficiárias de repique também conta no status Repique. */
export const temRepique = (l: Lancamento) => !!l.beneficiarios?.some((b) => b.repique);
export const temStatus = (l: Lancamento, s: StatusKey) => l.status === s || (s === "repique" && temRepique(l));

export function resumir(lista: Lancamento[]): Resumo {
  const porStatus = Object.fromEntries(
    (Object.keys(STATUS) as StatusKey[]).map((k) => [k, { qtd: 0, valor: 0 }]),
  ) as Resumo["porStatus"];
  let valor = 0,
    valorPago = 0;
  for (const l of lista) {
    valor += l.valor;
    valorPago += l.valorPago;
    porStatus[l.status].qtd++;
    porStatus[l.status].valor += l.valor;
    if (l.status !== "repique" && temRepique(l)) porStatus.repique.qtd++;
  }
  return { qtd: lista.length, valor, valorPago, porStatus };
}

export type LinhaRanking = {
  chave: string;
  nome: string;
  supervisor: string;
  qtd: number;
  valor: number;
  valorPago: number;
  pendente: number; // a pagar + auditoria
  problemas: number; // retido + cancelado + estorno
};

export function ranking(lista: Lancamento[], por: "vendedor" | "supervisor"): LinhaRanking[] {
  const m = new Map<string, LinhaRanking>();
  for (const l of lista) {
    const chave = por === "vendedor" ? l.vendedor : l.supervisor;
    let x = m.get(chave);
    if (!x) {
      x = { chave, nome: chave, supervisor: l.supervisor, qtd: 0, valor: 0, valorPago: 0, pendente: 0, problemas: 0 };
      m.set(chave, x);
    }
    x.qtd++;
    x.valor += l.valor;
    x.valorPago += l.valorPago;
    if (l.status === "programado" || l.status === "auditoria") x.pendente++;
    if (l.status === "retido" || l.status === "cancelado" || l.status === "estorno") x.problemas++;
  }
  return [...m.values()].sort((a, b) => b.valor - a.valor);
}

export function mesesDisponiveis(lista: Lancamento[]) {
  const s = new Set<string>();
  for (const l of lista) if (l.mes) s.add(l.mes);
  const hoje = new Date().toISOString().slice(0, 7);
  return [...s].filter((m) => m <= hoje).sort().reverse();
}
