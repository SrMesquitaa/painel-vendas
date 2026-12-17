// Pagamentos de confirmação (2ª e 3ª parcela do vendedor, aba Pgtos 150%) e inadimplência
// (Individual NE pela Pgtos 150%; PIM pela COBRANÇAS PIM; PIM e Perícia SP pela planilha NDI SP).
import type { Lancamento } from "./data";
import type { ContratoPim } from "./pimGeral";

// ======================= Pgtos 150% =======================

/** Uma linha da Pgtos 150% (um contrato do Individual NE), já compactada. */
export type Contrato150 = {
  contrato: string;
  cliente: string;
  vendedor: string;
  codVendedor: string;
  supervisor: string;
  filial: string;
  valorContrato: number; // mensalidade
  pct: string; // "50%" (recebe 50% na 1ª, 2ª e 3ª) ou "100%" (recebe tudo na 1ª)
  dataVenda: string; // yyyy-mm-dd
  dt1: string; // pagamento da 1ª ao vendedor
  // parcelas do cliente que entraram (2ª, 3ª e 4ª) e o período em que entraram
  e2: boolean; e3: boolean; e4: boolean;
  per2: string; per3: string; per4: string;
  // comissão do vendedor na 2ª e 3ª (só quem é 50%) e quando foi/será paga
  v2: number; v3: number;
  v1?: number; // comissão do vendedor na 1ª (coluna "1ª PARCELA")
  obs1?: string; // OBS da 1ª (ex.: "PGTO RETIDO")
  d2: string; d3: string;
  s2: boolean; s3: boolean; // Status 2ª / 3ª = Realizada
};

type G = (nome: string) => string;
export function montarContrato150(g: G, parseNum: (s: string) => number, parseData: (s: string) => string, norm: (s: string) => string): Contrato150 | null {
  const contrato = g("Contrato");
  if (!contrato) return null;
  const dataVenda = parseData(g("Data Venda")) || parseData(g("DT. PGTO 1ª"));
  return {
    contrato,
    cliente: g("Cliente"),
    vendedor: g("Vendedor"),
    codVendedor: g("Cod. Vendedor"),
    supervisor: norm(g("Supervisor")),
    filial: g("Filial"),
    valorContrato: parseNum(g("Valor Contrato")),
    pct: g("%"),
    dataVenda,
    dt1: parseData(g("DT. PGTO 1ª")),
    e2: !!g("2ª PARCELA"), e3: !!g("3ª PARCELA"), e4: !!g("4ª PARCELA"),
    per2: g("PERIODO 2"), per3: g("PERIODO 3"), per4: g("PERIODO 4"),
    v2: Math.abs(parseNum(g("VALOR 2"))), v3: Math.abs(parseNum(g("VALOR 3"))), v1: Math.abs(parseNum(g("1ª PARCELA"))), obs1: g("OBS"),
    d2: parseData(g("DT. PGTO 2ª")), d3: parseData(g("DT. PGTO 3ª")),
    s2: norm(g("Status 2ª")) === "REALIZADA", s3: norm(g("Status 3ª")) === "REALIZADA",
  };
}

// ======================= datas =======================

export const hoje = () => new Date().toLocaleDateString("sv-SE", { timeZone: "America/Sao_Paulo" });
/** soma meses a um "yyyy-mm" */
export function somaMes(ym: string, n: number) {
  const [y, m] = ym.split("-").map(Number);
  const t = y * 12 + (m - 1) + n;
  return Math.floor(t / 12) + "-" + String((t % 12) + 1).padStart(2, "0");
}
export function difMes(de: string, ate: string) {
  const [a, b] = de.split("-").map(Number);
  const [c, d] = ate.split("-").map(Number);
  return (c * 12 + d) - (a * 12 + b);
}
/** mês de referência: o último mês fechado (o mês corrente ainda está sendo lançado) */
export const mesReferencia = () => somaMes(hoje().slice(0, 7), -1);

const MESES: Record<string, string> = { JAN: "01", FEV: "02", MAR: "03", ABR: "04", MAI: "05", JUN: "06", JUL: "07", AGO: "08", SET: "09", OUT: "10", NOV: "11", DEZ: "12" };
/** "01 A 15 DE AGO 2026" → "2026-08" */
export function mesDoPeriodo(p: string) {
  const m = String(p || "").toUpperCase().match(/(JAN|FEV|MAR|ABR|MAI|JUN|JUL|AGO|SET|OUT|NOV|DEZ)\w*\s*(?:DE\s*)?(\d{4})/);
  return m ? m[2] + "-" + MESES[m[1]] : "";
}

// ======================= pagamentos de confirmação =======================

export type StatusConf = "pago" | "programado" | "a_programar" | "aguardando" | "nao_entrou";
export const STATUS_CONF: Record<StatusConf, { label: string; cor: string; ajuda: string }> = {
  pago: { label: "Pago", cor: "verde", ajuda: "Comissão da parcela já paga ao vendedor" },
  programado: { label: "Programado", cor: "azul", ajuda: "A parcela do cliente entrou e o pagamento ao vendedor já tem data" },
  a_programar: { label: "A programar", cor: "amarelo", ajuda: "A parcela do cliente entrou, mas o pagamento ainda não tem data" },
  aguardando: { label: "Aguardando cliente", cor: "cinza", ajuda: "A parcela do cliente ainda não entrou, mas está no prazo" },
  nao_entrou: { label: "Não entrou", cor: "vermelho", ajuda: "A parcela do cliente deveria ter entrado há mais de um mês e não entrou (inadimplente)" },
};

export type OrigemConf = "ind_ne" | "pim_sp" | "ind_sp" | "pme_sp";
export const ORIGEM_CONF: Record<OrigemConf, string> = { ind_ne: "Individual", pim_sp: "PIM SP", ind_sp: "Individual SP", pme_sp: "PME SP" };

export type Confirmacao = {
  id: string;
  origem: OrigemConf;
  contrato: string;
  cliente: string;
  vendedor: string;
  codVendedor: string;
  supervisor: string;
  filial: string;
  parcela: 2 | 3 | 4 | 8; // 8ª: só PIM SP (comissão do vitalício que também vai ao vendedor), quando já paga
  valor: number;
  dataVenda: string;
  periodo: string; // quando a parcela do cliente entrou (texto da planilha)
  mesCliente: string; // mês em que a parcela do cliente entrou / deveria entrar
  dataPgto: string; // pagamento ao vendedor (pago ou programado)
  status: StatusConf;
  mes: string; // mês usado no filtro de período: do pagamento; sem data, o da parcela do cliente
  pct: string;
  // situação das 3 parcelas do vendedor (mesmo desenho da tela de Pagamentos)
  parcelas: ["paga" | "pendente" | "nao_prevista", "paga" | "pendente" | "nao_prevista", "paga" | "pendente" | "nao_prevista"];
};

/** hora cheia em Brasília (0–23) */
export const horaBR = () => Number(new Date().toLocaleString("en-US", { timeZone: "America/Sao_Paulo", hour: "numeric", hourCycle: "h23" }));
/**
 * O pagamento ao vendedor sai sempre na data programada: a partir das 14h do dia (Brasília)
 * a parcela já conta como paga, mesmo que a planilha ainda não tenha sido atualizada.
 */
export function jaPago(dt: string) {
  if (!dt) return false;
  const hj = hoje();
  return dt < hj || (dt === hj && horaBR() >= 14);
}

export function montarConfirmacoes(cs: Contrato150[], ref = mesReferencia()): Confirmacao[] {
  const out: Confirmacao[] = [];
  const hj = hoje();
  for (const c of cs) {
    if (!c.dataVenda) continue;
    const mv = c.dataVenda.slice(0, 7);
    const parcelas: Confirmacao["parcelas"] = [
      c.dt1 && c.dt1 <= hj ? "paga" : "pendente",
      c.s2 || (c.e2 && jaPago(c.d2)) ? "paga" : c.e2 || c.v2 ? "pendente" : "nao_prevista",
      c.s3 || (c.e3 && jaPago(c.d3)) ? "paga" : c.e3 || c.v3 ? "pendente" : "nao_prevista",
    ];
    for (const n of [2, 3] as const) {
      const valor = n === 2 ? c.v2 : c.v3;
      if (!valor) continue; // quem recebeu 100% na 1ª não tem 2ª/3ª
      const entrou = n === 2 ? c.e2 : c.e3;
      const per = n === 2 ? c.per2 : c.per3;
      const dt = n === 2 ? c.d2 : c.d3;
      const realizada = n === 2 ? c.s2 : c.s3;
      const previsto = somaMes(mv, n - 1);
      const mesCliente = (entrou && mesDoPeriodo(per)) || previsto;
      const status: StatusConf = realizada
        ? "pago"
        : entrou
          ? dt ? (jaPago(dt) ? "pago" : "programado") : "a_programar"
          : previsto <= somaMes(ref, -1) ? "nao_entrou" : "aguardando";
      out.push({
        id: c.contrato + "|" + c.codVendedor + "|" + n,
        origem: "ind_ne",
        contrato: c.contrato,
        cliente: c.cliente,
        vendedor: c.vendedor,
        codVendedor: c.codVendedor,
        supervisor: c.supervisor,
        filial: c.filial,
        parcela: n,
        valor,
        dataVenda: c.dataVenda,
        periodo: entrou ? per : "",
        mesCliente,
        dataPgto: realizada || entrou ? dt : "",
        status,
        mes: (realizada || entrou) && dt ? dt.slice(0, 7) : mesCliente,
        pct: c.pct,
        parcelas,
      });
    }
  }
  return out;
}

/**
 * NDI SP (abas PIM e PERICIA): comissão da 2ª, 3ª e 4ª parcela, uma linha por empresa (PIM) ou
 * cliente (Individual SP) + parcela. A planilha marca "PAGO"/"PAGO 50%" já com a data programada
 * (às vezes futura): até a data (14h) é "programado"; depois, "pago". Repique, empresa, cancelado,
 * estorno e retido não são pagamento ao vendedor e ficam de fora.
 */
export function montarConfirmacoesSp(pimInfo: Lancamento[], periciaInfo: Lancamento[], mpeInfo: Lancamento[] = []): Confirmacao[] {
  type G = { origem: OrigemConf; chave: string; n: number; ls: Lancamento[] };
  const grupos = new Map<string, G>();
  const parcelasDe = new Map<string, Map<number, boolean>>(); // chave -> parcela -> paga
  const fora = new Set(["empresa", "repique", "cancelado", "estorno", "retido"]);
  // parcelas que entram no pagamento ao vendedor: 2ª a 4ª; no PIM SP também a 8ª, só as já pagas
  const entra = (origem: OrigemConf, l: Lancamento, n: number) =>
    (n >= 2 && n <= 4) || (origem === "pim_sp" && n === 8 && l.status === "pago");
  const somar = (origem: OrigemConf, lista: Lancamento[]) => {
    for (const l of lista) {
      const n = parseInt(l.parcela, 10);
      if (!Number.isFinite(n) || n < 1 || fora.has(l.status)) continue;
      // PIM: por empresa (5 primeiros); Individual SP: por família (titular + dependentes, 11 primeiros),
      // que é como o pagamento é lançado na coluna X
      const chave = String(l.contrato || "").trim().toUpperCase().slice(0, origem === "ind_sp" ? 11 : 5);
      if (!chave) continue;
      const pagou = (l.status === "pago" && (!l.dataPgto || jaPago(l.dataPgto))) || (l.status === "programado" && jaPago(l.dataPgto || (origem === "pme_sp" ? l.dataPrevista : "")));
      const pm = parcelasDe.get(origem + chave) || parcelasDe.set(origem + chave, new Map()).get(origem + chave)!;
      pm.set(n, (pm.get(n) || false) || pagou);
      if (!entra(origem, l, n)) continue;
      const k = `${origem}|${chave}|${n}|${l.codVendedor}`;
      (grupos.get(k) || grupos.set(k, { origem, chave, n, ls: [] }).get(k)!).ls.push(l);
    }
  };
  somar("pim_sp", pimInfo);
  somar("ind_sp", periciaInfo);
  // PME SP (aba MPE SP): já vem um lançamento por empresa + parcela, com a X (VL PAGO) do lote
  somar("pme_sp", mpeInfo);

  // Valor que o vendedor recebe = coluna X (VL PAGO) da NDI SP, como lançamos — não a coluna O (VL COMISSAO).
  // A X vem lançada numa linha só e cobre o pagamento inteiro: no PIM, por empresa + parcela + data;
  // no Individual SP, por família (titular e dependentes) + parcela + data. Aqui ela é repartida entre
  // as linhas cobertas, na proporção da base de cada uma. Sem X lançada ainda: estimativa pelo % da coluna V
  // ou 50% (PIM: sobre o VL BASE; Individual SP: sobre o VL COMISSAO), que é a regra de quase todos.
  const valorVend = new Map<Lancamento, number>();
  const repartir = (origem: OrigemConf, lista: Lancamento[]) => {
    const peso = (l: Lancamento) => Math.max(0, origem === "ind_sp" ? l.valor || 0 : l.valorBase || 0);
    // sem X: o % da coluna V (ex.: "PAGO 25%") ou, sem % lá, 50%
    const fator = (l: Lancamento) => {
      const m = (l.statusTexto || "").match(/(\d+(?:[.,]\d+)?)\s*%/);
      return m ? parseFloat(m[1].replace(",", ".")) / 100 : 0.5;
    };
    const blocos = new Map<string, Lancamento[]>();
    for (const l of lista) {
      const n = parseInt(l.parcela, 10);
      if (!entra(origem, l, n) || fora.has(l.status)) continue;
      // a X às vezes é lançada antes da data de pagamento: o bloco vale com ou sem data
      const c = String(l.contrato || "").trim().toUpperCase();
      const k = [l.codVendedor, l.dataPgto || "", origem === "ind_sp" ? c.slice(0, 11) : c.slice(0, 5), n].join("|");
      (blocos.get(k) || blocos.set(k, []).get(k)!).push(l);
    }
    for (const ls of blocos.values()) {
      const x = ls.reduce((s, l) => s + (l.vlPagoPlan || 0), 0);
      const pt = ls.reduce((s, l) => s + peso(l), 0);
      for (const l of ls) valorVend.set(l, x > 0 ? (pt ? (x * peso(l)) / pt : x / ls.length) : peso(l) * fator(l));
    }
  };
  repartir("pim_sp", pimInfo);
  repartir("ind_sp", periciaInfo);
  repartir("pme_sp", mpeInfo);

  const out: Confirmacao[] = [];
  for (const [k, g] of grupos) {
    // nome da linha onde a X foi lançada (no Individual SP, normalmente o titular)
    const l0 = g.ls.find((l) => (l.vlPagoPlan || 0) > 0) || g.ls[0];
    // PME SP: pagamento futuro fica em dataPrevista (o lançamento é "programado")
    const dt = g.ls.reduce((m, l) => { const d = l.dataPgto || (g.origem === "pme_sp" ? l.dataPrevista : ""); return d > m ? d : m; }, "");
    const marcadoPago = g.ls.some((l) => l.status === "pago");
    const status: StatusConf = dt ? (jaPago(dt) ? "pago" : "programado") : marcadoPago ? "pago" : "a_programar";
    const venc = g.ls.reduce((m, l) => (!m || (l.dataVenda && l.dataVenda < m) ? l.dataVenda : m), "");
    const pm = parcelasDe.get(g.origem + g.chave) || new Map<number, boolean>();
    const dot = (n: number) => (pm.get(n) ? "paga" : pm.has(n) ? "pendente" : "nao_prevista") as "paga" | "pendente" | "nao_prevista";
    const mesCliente = venc.slice(0, 7);
    out.push({
      id: k,
      origem: g.origem,
      contrato: g.chave,
      cliente: g.origem === "pim_sp" ? l0.empresa || l0.cliente : l0.cliente,
      vendedor: l0.vendedor,
      codVendedor: l0.codVendedor,
      supervisor: l0.supervisor,
      filial: l0.filial,
      parcela: g.n as 2 | 3 | 4 | 8,
      valor: g.ls.reduce((s, l) => s + (valorVend.get(l) ?? (l.valor || 0) * 0.5), 0),
      dataVenda: venc,
      periodo: "",
      mesCliente,
      dataPgto: dt,
      status,
      mes: dt ? dt.slice(0, 7) : mesCliente,
      // % que o vendedor recebe: o da coluna V (STATUS DE PGTO, ex.: "PAGO 50%"); sem % lá, a regra padrão de 50%
      pct: (g.ls.map((l) => (l.statusTexto || "").match(/(\d+(?:[.,]\d+)?)\s*%/)?.[1]).find(Boolean) || "50") + "%",
      parcelas: [dot(1), dot(2), dot(3)],
    });
  }
  return out;
}

// ======================= inadimplência =======================

export type Situacao = "inadimplente" | "atencao" | "em_dia" | "completo";
export const SITUACAO: Record<Situacao, { label: string; cor: string; ajuda: string }> = {
  inadimplente: { label: "Inadimplente", cor: "vermelho", ajuda: "Parcela da regra que venceu até o mês anterior ao de referência e não entrou" },
  atencao: { label: "Atenção", cor: "amarelo", ajuda: "Falta só a parcela do mês de referência (pode ser atraso de lançamento)" },
  em_dia: { label: "Em dia", cor: "azul", ajuda: "Todas as parcelas vencidas entraram" },
  completo: { label: "Completo", cor: "verde", ajuda: "Pagou todas as parcelas da regra" },
};

export type BaseInad = "ne" | "pim_ne" | "pim" | "pericia" | "vitalicio";
export const BASES: Record<BaseInad, { label: string; curto: string; unidade: string }> = {
  ne: { label: "Individual", curto: "Individual", unidade: "contratos" },
  pim_ne: { label: "PIM Fortaleza", curto: "PIM Fortaleza", unidade: "empresas" },
  pim: { label: "PIM SP", curto: "PIM SP", unidade: "empresas" },
  pericia: { label: "Individual SP", curto: "Individual SP", unidade: "clientes" },
  vitalicio: { label: "Vitalício PIM", curto: "Vitalício PIM", unidade: "empresas" },
};

export type ItemInad = {
  id: string;
  base: BaseInad;
  codigo: string; // contrato / CD EMPRESA / CD USUARIO
  cliente: string;
  vendedor: string;
  codVendedor: string;
  supervisor: string;
  entrada: string; // yyyy-mm da 1ª parcela / venda
  ultima: number; // última parcela que entrou
  ultimoMes: string; // yyyy-mm da última parcela que entrou
  faltando: string; // ex. "2ª, 3ª"
  situacao: Situacao;
  avaliado: boolean; // entra na taxa (entrada até 2 meses antes da referência)
  valorParcela: number; // mensalidade / valor médio da parcela
  recebido: number;
  emAberto: number; // NE: mensalidades que não entraram; SP: comissão da empresa que deixou de entrar
  comissaoTravada: number; // NE: 2ª/3ª do vendedor que não sai porque a parcela não entrou
  regra?: string;
  mes: string; // filtro de período = mês de entrada
  perdaVend?: number; // comissão que o vendedor deixa de receber (1ª a 3ª), quando dá para calcular pela regra do vendedor
};

const ord = (n: number) => n + "ª";

/** Individual NE: 2ª, 3ª e 4ª parcela do cliente pela Pgtos 150%. */
/** ate: última parcela olhada (supervisor e vendedor: 3, o vendedor recebe até a 3ª). */
export function inadNe(cs: Contrato150[], ref = mesReferencia(), ate = 4): ItemInad[] {
  const out: ItemInad[] = [];
  for (const c of cs) {
    if (!c.dataVenda) continue;
    const mv = c.dataVenda.slice(0, 7);
    if (mv > ref) continue;
    const m = Math.min(ate, c.e4 ? 4 : c.e3 ? 3 : c.e2 ? 2 : 1);
    const esperado = Math.min(ate, difMes(mv, ref) + 1);
    const ultimoMes = mesDoPeriodo(m === 4 ? c.per4 : m === 3 ? c.per3 : m === 2 ? c.per2 : "") || somaMes(mv, m - 1);
    const faltam: number[] = [];
    for (let n = m + 1; n <= esperado; n++) faltam.push(n);
    // como no PIM: atrasado e sem nenhuma parcela no mês de referência nem no anterior = inadimplente
    const situacao: Situacao = m >= ate ? "completo" : m >= esperado ? "em_dia" : ultimoMes <= somaMes(ref, -2) ? "inadimplente" : "atencao";
    const travada = (faltam.includes(2) ? c.v2 : 0) + (faltam.includes(3) ? c.v3 : 0);
    out.push({
      id: "ne|" + c.contrato + "|" + c.codVendedor,
      base: "ne",
      codigo: c.contrato,
      cliente: c.cliente,
      vendedor: c.vendedor,
      codVendedor: c.codVendedor,
      supervisor: c.supervisor,
      entrada: mv,
      ultima: m,
      ultimoMes,
      faltando: faltam.map(ord).join(", "),
      situacao,
      avaliado: mv <= somaMes(ref, -2),
      valorParcela: c.valorContrato,
      recebido: c.valorContrato * m,
      emAberto: situacao === "inadimplente" || situacao === "atencao" ? c.valorContrato * faltam.length : 0,
      comissaoTravada: situacao === "inadimplente" || situacao === "atencao" ? travada : 0,
      regra: c.pct,
      mes: mv,
    });
  }
  return out;
}

/** PIM (fora de SP): mesma regra do Individual — 2ª, 3ª e 4ª parcela do cliente. */
export function inadPimNe(cs: ContratoPim[], ref = mesReferencia(), ate = 4): ItemInad[] {
  const out: ItemInad[] = [];
  for (const c of cs) {
    if (c.cancelado || !c.entrada || c.entrada > ref) continue;
    const mv = c.entrada;
    const m = Math.min(ate, c.e4 ? 4 : c.e3 ? 3 : c.e2 ? 2 : 1);
    const esperado = Math.min(ate, difMes(mv, ref) + 1);
    const ultimoMes = (m === 4 ? c.m4 : m === 3 ? c.m3 : m === 2 ? c.m2 : "") || somaMes(mv, m - 1);
    const faltam: number[] = [];
    for (let n = m + 1; n <= esperado; n++) faltam.push(n);
    const situacao: Situacao = m >= ate ? "completo" : m >= esperado ? "em_dia" : ultimoMes <= somaMes(ref, -2) ? "inadimplente" : "atencao";
    out.push({
      id: "pimne|" + c.proposta + "|" + c.empresa + "|" + c.codVendedor,
      base: "pim_ne",
      codigo: c.proposta,
      cliente: c.empresa,
      vendedor: c.vendedor,
      codVendedor: c.codVendedor,
      supervisor: c.supervisor,
      entrada: mv,
      ultima: m,
      ultimoMes,
      faltando: faltam.map(ord).join(", "),
      situacao,
      avaliado: mv <= somaMes(ref, -2),
      valorParcela: c.valor,
      recebido: c.valor * m,
      emAberto: situacao === "inadimplente" || situacao === "atencao" ? c.valor * faltam.length : 0,
      comissaoTravada: 0,
      mes: mv,
    });
  }
  return out;
}

type Grupo = { parcelas: Map<number, { mes: string; base: number; comissao: number }>; recente: Lancamento };
function agrupar(ls: Lancamento[], chave: (l: Lancamento) => string) {
  const m = new Map<string, Grupo>();
  for (const l of ls) {
    const k = chave(l);
    const n = parseInt(l.parcela, 10);
    if (!k || !Number.isFinite(n) || n < 1) continue;
    let g = m.get(k);
    if (!g) m.set(k, (g = { parcelas: new Map(), recente: l }));
    if ((l.dataVenda || "") > (g.recente.dataVenda || "")) g.recente = l;
    const p = g.parcelas.get(n) || { mes: l.mes, base: 0, comissao: 0 };
    if (l.mes && (!p.mes || l.mes < p.mes)) p.mes = l.mes;
    p.base += l.valorBase;
    p.comissao += l.valor;
    g.parcelas.set(n, p);
  }
  return m;
}
const media = (g: Grupo, ns: number[]) => {
  const vs = ns.map((n) => g.parcelas.get(n)?.base || 0).filter((v) => v > 0);
  return vs.length ? vs.reduce((a, b) => a + b, 0) / vs.length : 0;
};

/** PIM SP: cada CD EMPRESA. Regra 1ª, 2ª e 3ª 100%, 4ª 50%; da 5ª em diante é vitalício. */
export function inadPim(pimInfo: Lancamento[], ref = mesReferencia(), ate = 4): ItemInad[] {
  const out: ItemInad[] = [];
  const regra: Record<number, number> = { 1: 1, 2: 1, 3: 1, 4: 0.5 };
  for (const [cod, g] of agrupar(pimInfo, (l) => String(l.contrato || "").trim().toUpperCase().slice(0, 5))) {
    const p1 = g.parcelas.get(1);
    if (!p1?.mes || p1.mes > ref) continue; // sem a 1ª (sem adesão) fica de fora
    const ns = [...g.parcelas.keys()].filter((n) => n <= ate);
    const m = Math.max(...ns);
    const ultimoMes = [...g.parcelas.entries()].filter(([n]) => n <= ate).reduce((a, [, p]) => (p.mes > a ? p.mes : a), "");
    const esperado = Math.min(ate, difMes(p1.mes, ref) + 1);
    const situacao: Situacao = m >= ate ? "completo" : m >= esperado ? "em_dia" : ultimoMes <= somaMes(ref, -2) ? "inadimplente" : "atencao";
    const faltam: number[] = [];
    for (let n = m + 1; n <= esperado; n++) faltam.push(n);
    const vp = media(g, ns);
    const r = g.recente;
    out.push({
      id: "pim|" + cod,
      base: "pim",
      codigo: cod,
      cliente: r.empresa || r.cliente,
      vendedor: r.vendedor,
      codVendedor: r.codVendedor || "",
      supervisor: r.supervisor,
      entrada: p1.mes,
      ultima: m,
      ultimoMes,
      faltando: situacao === "inadimplente" || situacao === "atencao" ? faltam.map(ord).join(", ") : "",
      situacao,
      avaliado: p1.mes <= somaMes(ref, -2),
      valorParcela: vp,
      recebido: ns.reduce((a, n) => a + (g.parcelas.get(n)?.comissao || 0), 0),
      emAberto: situacao === "inadimplente" || situacao === "atencao" ? faltam.reduce((a, n) => a + vp * regra[n], 0) : 0,
      comissaoTravada: 0,
      mes: p1.mes,
    });
  }
  return out;
}

/** Individual SP (aba PERICIA): cada CD USUARIO. Até mar/26: 1ª e 2ª 100%, 6ª e 13ª 50%. A partir de abr/26: 1ª, 2ª e 3ª 100%. */
export function inadPericia(perInfo: Lancamento[], ref = mesReferencia(), ate = 99): ItemInad[] {
  const out: ItemInad[] = [];
  for (const [cod, g] of agrupar(perInfo, (l) => String(l.contrato || "").trim().toUpperCase())) {
    const p1 = g.parcelas.get(1);
    if (!p1?.mes || p1.mes > ref) continue;
    if (![...g.parcelas.values()].some((p) => p.base || p.comissao)) continue; // tudo zerado
    const antiga = p1.mes <= "2026-03";
    const regra: Record<number, number> = antiga ? { 1: 1, 2: 1, 6: 0.5, 13: 0.5 } : { 1: 1, 2: 1, 3: 1 };
    const daRegra = Object.keys(regra).map(Number).filter((n) => n <= ate);
    const faltam = daRegra.filter((n) => n > 1 && !g.parcelas.has(n) && somaMes(p1.mes, n - 1) <= somaMes(ref, -1));
    const noMes = daRegra.filter((n) => n > 1 && !g.parcelas.has(n) && somaMes(p1.mes, n - 1) === ref);
    const todas = daRegra.every((n) => g.parcelas.has(n));
    const situacao: Situacao = faltam.length ? "inadimplente" : noMes.length ? "atencao" : todas ? "completo" : "em_dia";
    const ns = [...g.parcelas.keys()].filter((n) => n <= ate);
    const m = Math.max(...ns);
    const vp = media(g, ns);
    const r = g.recente;
    const falta = faltam.length ? faltam : noMes;
    out.push({
      id: "per|" + cod,
      base: "pericia",
      codigo: cod,
      cliente: r.cliente,
      vendedor: r.vendedor,
      codVendedor: r.codVendedor || "",
      supervisor: r.supervisor,
      entrada: p1.mes,
      ultima: m,
      ultimoMes: [...g.parcelas.entries()].filter(([n]) => n <= ate).reduce((a, [, p]) => (p.mes > a ? p.mes : a), ""),
      faltando: situacao === "inadimplente" || situacao === "atencao" ? falta.map(ord).join(", ") : "",
      situacao,
      avaliado: p1.mes <= somaMes(ref, -2),
      valorParcela: vp,
      recebido: daRegra.reduce((a, n) => a + (g.parcelas.get(n)?.comissao || 0), 0),
      emAberto: falta.reduce((a, n) => a + vp * regra[n], 0) * (situacao === "inadimplente" || situacao === "atencao" ? 1 : 0),
      comissaoTravada: 0,
      regra: antiga ? "Até mar/26" : "A partir de abr/26",
      mes: p1.mes,
    });
  }
  return out;
}

/** Vitalício PIM (só master): empresas que pagaram as 4 parcelas e não têm vitalício lançado no mês de referência nem no anterior. */
export function inadVitalicio(pimInfo: Lancamento[], vitPim: Lancamento[], ref = mesReferencia()): ItemInad[] {
  const vit = agrupar(vitPim, (l) => String(l.contrato || "").trim().toUpperCase().slice(0, 5));
  const out: ItemInad[] = [];
  for (const [cod, g] of agrupar(pimInfo, (l) => String(l.contrato || "").trim().toUpperCase().slice(0, 5))) {
    const p4 = g.parcelas.get(4);
    if (!p4?.mes || somaMes(p4.mes, 1) > somaMes(ref, -1)) continue; // ainda não deveria estar no vitalício
    const v = vit.get(cod);
    const meses = new Set<string>();
    let recebido = 0;
    for (const [n, p] of v?.parcelas || []) if (n >= 5) { meses.add(p.mes); recebido += p.comissao; }
    const ultimoMes = [...meses].sort().pop() || "";
    const situacao: Situacao = meses.has(ref) ? "em_dia" : meses.has(somaMes(ref, -1)) ? "atencao" : "inadimplente";
    const vp = media(g, [1, 2, 3, 4]);
    const r = g.recente;
    out.push({
      id: "vit|" + cod,
      base: "vitalicio",
      codigo: cod,
      cliente: r.empresa || r.cliente,
      vendedor: r.vendedor,
      codVendedor: r.codVendedor || "",
      supervisor: r.supervisor,
      entrada: g.parcelas.get(1)?.mes || p4.mes,
      ultima: Math.max(4, ...(v ? [...v.parcelas.keys()] : [])),
      ultimoMes: ultimoMes || p4.mes,
      faltando: situacao === "em_dia" ? "" : situacao === "atencao" ? "vitalício do mês" : "vitalício",
      situacao,
      avaliado: true,
      valorParcela: vp,
      recebido,
      emAberto: situacao === "em_dia" ? 0 : vp * 0.04, // 4% da parcela por mês
      comissaoTravada: 0,
      mes: g.parcelas.get(1)?.mes || p4.mes,
    });
  }
  return out;
}
