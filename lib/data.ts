import { config, isDemo } from "./config";
import { batchGet } from "./sheets";
import { getEstornos, type EstornoHap } from "./hapvidaEst";
import { lerSnapshot, salvarSnapshot, emSegundoPlano } from "./snapshot";
import { gerarDemo } from "./demo";
import livro from "../data/livro.json";
import { montarContrato150, type Contrato150 } from "./cobranca";

// ======================= tipos =======================

export type StatusKey =
  | "pago"
  | "programado"
  | "auditoria"
  | "retido"
  | "cancelado"
  | "estorno"
  | "empresa"
  | "repique";

export const STATUS: Record<StatusKey, { label: string; cor: string; ajuda: string }> = {
  pago: { label: "Pago", cor: "verde", ajuda: "Comissão já paga ao vendedor" },
  programado: { label: "A pagar", cor: "azul", ajuda: "Pagamento programado, aguardando a data" },
  auditoria: { label: "Em auditoria", cor: "amarelo", ajuda: "Aguardando liberação da auditoria" },
  retido: { label: "Retido", cor: "laranja", ajuda: "Pagamento retido" },
  cancelado: { label: "Cancelado", cor: "vermelho", ajuda: "Pagamento cancelado" },
  estorno: { label: "Estorno", cor: "roxo", ajuda: "Comissão descontada / estornada" },
  empresa: { label: "Empresa", cor: "cinza", ajuda: "Parcela que fica com a empresa" },
  repique: { label: "Repique", cor: "rosa", ajuda: "Repique" },
};

export type FonteKey = "ind_ne" | "pim_ne" | "pim_sp" | "pme_sp" | "ind_sp" | "vit_pim" | "vit_ind";

// na lista de lançamentos: Individual, PIM SP e Individual SP primeiro; vitalício por último
const vitalicioPorUltimo = (f: FonteKey) => (f === "vit_pim" || f === "vit_ind" ? 1 : 0);

export const FONTES: Record<FonteKey, { label: string; curto: string; grupo: string }> = {
  ind_ne: { label: "Individual – 1ª parcela", curto: "Individual", grupo: "1 Parcela do Vendedor" },
  pim_ne: { label: "PIM", curto: "PIM", grupo: "Estornos Hapvida" }, // PIM/MPE fora de SP (hoje só nos estornos do portal)
  pim_sp: { label: "PIM SP", curto: "PIM SP", grupo: "NDI SP" },
  pme_sp: { label: "PME SP", curto: "PME SP", grupo: "NDI SP" },
  ind_sp: { label: "Individual SP", curto: "Individual SP", grupo: "NDI SP" },
  vit_pim: { label: "Vitalício PIM", curto: "Vitalício PIM", grupo: "NDI SP" },
  vit_ind: { label: "Vitalício Individual", curto: "Vitalício IND", grupo: "NDI SP" },
};

export type Parcela = "paga" | "pendente" | "nao_prevista";

export type Lancamento = {
  id: string;
  fonte: FonteKey;
  contrato: string; // contrato (NE) ou CD USUARIO (SP)
  cliente: string; // cliente / NM USUARIO
  empresa: string; // empresa (PIM)
  cpf: string;
  vendedor: string;
  codVendedor: string;
  supervisor: string; // normalizado (maiúsculo, sem acento)
  filial: string;
  parcela: string; // nº da parcela (SP) ou "1"
  percentual: string;
  valorBase: number; // valor do contrato / VL BASE
  valor: number; // comissão do vendedor
  valorPago: number;
  vlPagoPlan?: number; // NDI SP: coluna X (VL PAGO) como está na planilha — às vezes é o total de várias linhas, lançado numa só
  dataVenda: string; // yyyy-mm-dd (NE: data venda/solicitação; SP: vencimento)
  mes: string; // yyyy-mm, usado no filtro de período
  dataPgto: string; // yyyy-mm-dd (quando pagamos o vendedor)
  dataPrevista: string; // yyyy-mm-dd (pagamento programado, para os "a pagar")
  status: StatusKey;
  statusTexto: string; // texto original da planilha
  repique: boolean;
  parcela2: Parcela; // só Individual NE (Pgtos 150%)
  parcela3: Parcela;
  /** PIM SP (ADIANT. PIM): parcelas da empresa na aba PIM 2025/26, ex. "1:paga,2:paga,3:pendente" */
  parcelasPim?: string;
  /** aba PIM: usuário anterior do repique (coluna S, "S 3010V...") */
  repiqueDe?: string;
  /** PIM SP (ADIANT. PIM): beneficiárias da empresa na 1ª parcela da aba PIM (titular e repiques) */
  beneficiarios?: Beneficiario[];
};
export type Beneficiario = { nome: string; codigo: string; repique: boolean; anterior: string; base: number };

// ======================= utilitários =======================

export function norm(s: string | undefined | null) {
  return String(s ?? "")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .toUpperCase();
}

export function parseNum(s: string): number {
  if (!s) return 0;
  const t = String(s).replace(/R\$|\s/g, "");
  // "1.474,24" → 1474.24 ; "1474.24" → 1474.24
  const n = t.includes(",") ? Number(t.replace(/\./g, "").replace(",", ".")) : Number(t);
  return Number.isFinite(n) ? n : 0;
}

export function parseData(s: string): string {
  const m = String(s || "").match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/);
  if (!m) return "";
  return `${m[3]}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}`;
}

function refParaMes(ref: string): string {
  const m = String(ref || "").match(/^(\d{1,2})\/(\d{4})$/);
  return m ? `${m[2]}-${m[1].padStart(2, "0")}` : "";
}

/** Status da aba Pagamentos (1 Parcela do Vendedor). */
export function statusPagamentos(transf: string, auditoria: string, statusPg: string): StatusKey {
  const t = norm(transf);
  const a = norm(auditoria);
  if (t === "REALIZADA") return "pago";
  if (t === "CANCELADA") return "cancelado";
  if (t === "DESCONTADA" || t.includes("ESTORN")) return "estorno";
  if (t === "VALOR RETIDO" || a === "PGTO RETIDO") return "retido";
  if (t.includes("AUDITORIA") || a.includes("AUDITORIA")) return "auditoria";
  if (norm(statusPg).startsWith("PAGO")) return "pago";
  return "programado";
}

/** Status das abas da NDI SP ("STATUS DE PGTO" / "STATUS PG" / "STATUS"). */
export function statusNdi(s: string): StatusKey {
  const t = norm(s);
  if (!t) return "programado";
  if (t.startsWith("PAGO") || t === "RECEBIDO") return "pago";
  if (t === "EMPRESA") return "empresa";
  if (t.startsWith("REPIQUE") || t === "REOIQUE") return "repique";
  if (t.startsWith("CANCEL")) return "cancelado";
  if (t.includes("ESTORN") || t.includes("DESCONT") || t.includes("DEVOLVID")) return "estorno";
  if (t.includes("RETID")) return "retido";
  return "programado";
}

/** Getter de colunas por nome do cabeçalho (primeira ocorrência, ignora acento/espaço). */
function colunas(header: string[]) {
  const map = new Map<string, number>();
  header.forEach((h, i) => {
    const k = norm(h);
    if (k && !map.has(k)) map.set(k, i);
  });
  return (r: string[]) =>
    (nome: string) => {
      const i = map.get(norm(nome));
      return i === undefined ? "" : String(r[i] ?? "").trim();
    };
}

// ======================= montagem por fonte =======================

export function montarPagamentos(pag: string[][], p150: string[][]): Lancamento[] {
  const parcelas = new Map<string, { p2: Parcela; p3: Parcela; dataVenda: string; cpf: string }>();
  if (p150.length > 1) {
    const col = colunas(p150[0]);
    const parc = (prev: string, valor: string, st: string): Parcela =>
      norm(st) === "REALIZADA" ? "paga" : prev || valor ? "pendente" : "nao_prevista";
    for (const r of p150.slice(1)) {
      const g = col(r);
      const c = g("Contrato");
      if (!c) continue;
      parcelas.set(`${c}|${g("Cod. Vendedor")}`, {
        p2: parc(g("2ª PARCELA"), g("VALOR 2"), g("Status 2ª")),
        p3: parc(g("3ª PARCELA"), g("VALOR 3"), g("Status 3ª")),
        dataVenda: parseData(g("Data Venda")),
        cpf: g("CPF"),
      });
    }
  }
  if (pag.length < 2) return [];
  const col = colunas(pag[0]);
  const out: Lancamento[] = [];
  pag.slice(1).forEach((r, n) => {
    const g = col(r);
    const contrato = g("Contrato");
    const vendedor = g("Vendedor");
    if (!contrato && !vendedor) return;
    const cod = g("Cod. Vendedor");
    const extra = parcelas.get(`${contrato}|${cod}`);
    const dataVenda = extra?.dataVenda || parseData(g("Data Solicitação"));
    const transf = g("Transferencia");
    const st = statusPagamentos(transf, g("Auditoria"), g("Status"));
    const valor = Math.abs(parseNum(g("Valor Vendedor")));
    out.push({
      id: `ne${n + 2}`,
      fonte: "ind_ne",
      contrato,
      cliente: g("Cliente"),
      empresa: "",
      cpf: extra?.cpf || "",
      vendedor,
      codVendedor: cod,
      supervisor: norm(g("Supervisor")),
      filial: g("Filial"),
      parcela: "1",
      percentual: g("%"),
      valorBase: parseNum(g("Valor Contrato")),
      valor,
      valorPago: st === "pago" ? valor : 0,
      dataVenda,
      mes: dataVenda.slice(0, 7) || refParaMes(g("Ref")),
      dataPgto: st === "pago" ? parseData(g("Data Status")) : "",
      // só os já programados têm data; "em auditoria" ainda não foi programado
      dataPrevista: st === "programado" ? parseData(g("Vencimento")) : "",
      status: st,
      statusTexto: transf || g("Status") || g("Auditoria"),
      repique: norm(g("Repique")).startsWith("S"),
      parcela2: extra?.p2 || "nao_prevista",
      parcela3: extra?.p3 || "nao_prevista",
    });
  });
  return out;
}

/** PIM 2025/26, PERICIA 2025/26, VITALICIO PIM, VITALICIO IND (mesmo layout). */
export function montarNdi(rows: string[][], fonte: FonteKey): Lancamento[] {
  if (rows.length < 2) return [];
  const col = colunas(rows[0]);
  const out: Lancamento[] = [];
  rows.slice(1).forEach((r, n) => {
    const g = col(r);
    const vendedor = g("VENDEDOR");
    const usuario = g("CD USUARIO");
    if (!vendedor && !usuario) return;
    const stTxt = g("STATUS DE PGTO") || g("STATUS PG");
    const st = statusNdi(stTxt);
    const venc = parseData(g("VENCIMENTO"));
    const valor = parseNum(g("VL COMISSAO"));
    const pago = parseNum(g("VL PAGO"));
    const empresa = g("EMPRESA");
    out.push({
      id: `${fonte}${n + 2}`,
      fonte,
      contrato: usuario,
      cliente: g("NM USUARIO"),
      empresa: norm(empresa) === "I N D I V I D U A L" ? "" : empresa,
      cpf: "",
      vendedor,
      codVendedor: g("CD VENDEDOR"),
      supervisor: norm(g("SUPERVISOR")),
      filial: g("FILIAL"),
      parcela: g("PARCELA"),
      percentual: g("%") ? `${g("%")}%` : "",
      valorBase: parseNum(g("VL BASE")),
      valor,
      // VL PAGO na planilha às vezes é o total do lote (só na 1ª linha), então usamos a comissão da linha
      valorPago: st === "pago" ? valor || pago : 0,
      vlPagoPlan: pago,
      dataVenda: venc,
      mes: venc.slice(0, 7),
      dataPgto: parseData(g("DATA DE PGTO") || g("DT PG 8ª")),
      dataPrevista: "",
      status: st,
      statusTexto: stTxt,
      repique: norm(g("REPIQUE/USUARIO ANT.")).startsWith("S") || st === "repique",
      repiqueDe: (g("REPIQUE/USUARIO ANT.").match(/^\s*S\s+(\S+)/i) || [])[1] || "",
      parcela2: "nao_prevista",
      parcela3: "nao_prevista",
    });
  });
  return out;
}

/**
 * PIM SP: o ADIANT. PIM só tem a linha paga (a titular). As outras beneficiárias da mesma empresa na 1ª parcela
 * da aba PIM (as que entraram como REPIQUE, sem valor) ficam em "mais informações" do lançamento da titular,
 * e a titular também entra no filtro de Repique.
 */
export function marcarBeneficiariosPim(lancamentos: Lancamento[], pimInfo: Lancamento[]): void {
  const porEmpresa = new Map<string, Lancamento[]>();
  for (const p of pimInfo) {
    if (parseInt(p.parcela, 10) !== 1) continue;
    const emp = String(p.contrato || "").trim().toUpperCase().slice(0, 5);
    if (emp.length < 5) continue;
    (porEmpresa.get(emp) || porEmpresa.set(emp, []).get(emp)!).push(p);
  }
  for (const l of lancamentos) {
    if (l.fonte !== "pim_sp" || l.status === "estorno") continue;
    const emp = String(l.contrato || "").trim().toUpperCase().slice(0, 5);
    const ls = porEmpresa.get(emp);
    if (!ls) continue;
    const vistos = new Set<string>();
    const bs: Beneficiario[] = [];
    for (const p of ls) {
      const cod = String(p.contrato || "").trim().toUpperCase();
      if (!cod || vistos.has(cod)) continue;
      vistos.add(cod);
      bs.push({ nome: p.cliente, codigo: cod, repique: p.repique || p.status === "repique", anterior: p.repiqueDe || "", base: p.valorBase });
    }
    if (!bs.some((b) => b.repique)) continue;
    bs.sort((a, b) => Number(a.repique) - Number(b.repique) || a.codigo.localeCompare(b.codigo));
    l.beneficiarios = bs;
  }
}

/**
 * PIM SP: o ADIANT. PIM traz só o código da empresa (5 dígitos); as parcelas vêm da aba PIM 2025/26
 * (CD EMPRESA = 5 primeiros dígitos do CD USUARIO, coluna R = PARCELA). Parcela paga se alguma linha dela está PAGO.
 */
export function marcarParcelasPim(lancamentos: Lancamento[], pimInfo: Lancamento[]) {
  const porEmpresa = new Map<string, Map<number, boolean>>();
  for (const p of pimInfo) {
    const emp = String(p.contrato || "").trim().toUpperCase().slice(0, 5);
    const n = parseInt(p.parcela, 10);
    if (emp.length < 5 || !Number.isFinite(n) || n < 1) continue;
    const m = porEmpresa.get(emp) || porEmpresa.set(emp, new Map()).get(emp)!;
    m.set(n, (m.get(n) || false) || p.status === "pago");
  }
  for (const l of lancamentos) {
    if (l.fonte !== "pim_sp") continue;
    const m = porEmpresa.get(String(l.contrato || "").trim().toUpperCase().slice(0, 5));
    if (!m?.size) continue;
    l.parcelasPim = [...m].sort((a, b) => a[0] - b[0]).map(([n, paga]) => `${n}:${paga ? "paga" : "pendente"}`).join(",");
  }
}

/**
 * PME SP (aba MPE SP): uma linha por vida, no layout da aba PIM. O pagamento ao vendedor é por empresa e parcela:
 * VL PAGO (lançado na 1ª linha do lote) ou, sem ele, o VL BASE das vidas × o % do status ("PAGO 50%").
 * Vira um lançamento por empresa + parcela, como o PIM SP; as bolinhas de parcela vêm das próprias linhas.
 */
export function montarMpe(rows: string[][]): Lancamento[] {
  if (rows.length < 2) return [];
  const col = colunas(rows[0]);
  type G = { linha: number; empresa: string; cdEmp: string; parcela: string; vendedor: string; codVend: string; sup: string; filial: string; base: number; pago: number; status: string; venc: string; dtPg: string; vidas: number };
  const grupos = new Map<string, G>();
  rows.slice(1).forEach((r, n) => {
    const g = col(r);
    const usuario = g("CD USUARIO");
    const cdEmp = (g("CD EMPRESA") || usuario.slice(0, 5)).trim().toUpperCase();
    if (!cdEmp || !g("VENDEDOR")) return;
    const parcela = g("PARCELA") || "1";
    const k = `${cdEmp}|${parcela}`;
    const x =
      grupos.get(k) ||
      grupos.set(k, { linha: n + 2, empresa: g("EMPRESA"), cdEmp, parcela, vendedor: g("VENDEDOR"), codVend: g("CD VENDEDOR"), sup: g("SUPERVISOR"), filial: g("FILIAL"), base: 0, pago: 0, status: "", venc: "", dtPg: "", vidas: 0 }).get(k)!;
    x.base += parseNum(g("VL BASE"));
    x.pago += parseNum(g("VL PAGO"));
    x.vidas++;
    x.status ||= g("STATUS DE PGTO");
    x.venc ||= parseData(g("VENCIMENTO"));
    x.dtPg ||= parseData(g("DATA DE PGTO"));
  });
  const parcelasEmp = new Map<string, Map<number, boolean>>();
  for (const x of grupos.values()) {
    const m = parcelasEmp.get(x.cdEmp) || parcelasEmp.set(x.cdEmp, new Map()).get(x.cdEmp)!;
    const n = parseInt(x.parcela, 10);
    if (Number.isFinite(n)) m.set(n, (m.get(n) || false) || statusNdi(x.status) === "pago");
  }
  return [...grupos.values()].map((x) => {
    // "PAGO" com data de pagamento futura: ainda é programado (a planilha já deixa lançado o próximo pagamento)
    const st0 = statusNdi(x.status);
    const futuro = st0 === "pago" && !!x.dtPg && x.dtPg > hojeISO();
    const st: StatusKey = futuro ? "programado" : st0;
    const pct = Number((x.status.match(/(\d+)\s*%/) || [])[1]) || 100;
    const valor = x.pago || Math.round(x.base * pct) / 100;
    const data = x.dtPg || x.venc;
    const m = parcelasEmp.get(x.cdEmp)!;
    return {
      id: `pme_sp${x.linha}`,
      fonte: "pme_sp" as FonteKey,
      contrato: x.cdEmp,
      cliente: x.empresa,
      empresa: `${x.vidas} vida${x.vidas === 1 ? "" : "s"}`,
      cpf: "",
      vendedor: x.vendedor,
      codVendedor: x.codVend,
      supervisor: norm(x.sup),
      filial: x.filial || "NDI SP",
      parcela: x.parcela,
      percentual: `${pct}%`,
      valorBase: x.base,
      valor,
      valorPago: st === "pago" ? valor : 0,
      dataVenda: data,
      mes: data.slice(0, 7),
      dataPgto: st === "pago" ? x.dtPg : "",
      dataPrevista: st === "pago" ? "" : x.dtPg,
      status: st,
      statusTexto: x.status,
      vlPagoPlan: x.pago,
      repique: false,
      parcela2: "nao_prevista" as Parcela,
      parcela3: "nao_prevista" as Parcela,
      parcelasPim: [...m].sort((a, b) => a[0] - b[0]).map(([n, paga]) => `${n}:${paga ? "paga" : "pendente"}`).join(","),
    };
  });
}

/** ADIANT. PIM e ADIANT. IND. */
const hojeISO = () => new Date().toLocaleDateString("sv-SE", { timeZone: "America/Sao_Paulo" });

// Pagamentos de comissão de SP (abas ADIANT. PIM e ADIANT. IND) — é o que de fato foi pago.
//  - ADIANT. PIM: col. E (VL PAGO) = valor cheio; se a col. F (50%) tiver valor, foi pago 50% (o valor da F); senão, 100%.
//  - ADIANT. IND: col. E (VL TOTAL), sempre 100%.
//  - Repiques não entram (não são pagos).
/**
 * Estornos do Portal de Comissão: o relatório não traz vendedor, então o vendedor/supervisor vêm do
 * lançamento da planilha com o mesmo contrato / CD USUARIO. Se a planilha já tem esse contrato como
 * estorno, não duplica.
 */
type Dono = { vendedor: string; codVendedor: string; supervisor: string };
export type DonosExtra = {
  contratoVend: Map<string, string>; // Pgtos 150%: contrato (11) -> cód. vendedor
  porCodVend: Map<string, Dono>; // cód. vendedor -> vendedor/supervisor
  empresas: Map<string, Dono>; // LIVRO 2025: código da empresa (5 primeiros da carteirinha) -> dono
  usuarios: Map<string, string>; // relatórios analíticos (notas): CD USUARIO -> cód. vendedor
  empresasVend: Map<string, string>; // relatórios analíticos: código da empresa -> cód. vendedor
};

export function montarEstornosHap(estornos: EstornoHap[], base: Lancamento[], pimInfo: Lancamento[], extra?: DonosExtra): Lancamento[] {
  const porCod = new Map<string, Lancamento[]>();
  const add = (k: string, l: Lancamento) => k && (porCod.get(k) || porCod.set(k, []).get(k)!).push(l);
  for (const l of [...base, ...pimInfo]) {
    const k = String(l.contrato || "").trim().toUpperCase();
    add(k, l);
    if (k.length > 11) add(k.slice(0, 11), l);
  }
  const out: Lancamento[] = [];
  estornos.forEach((e, i) => {
    if (!e.desconto) return;
    const achados = porCod.get(e.codBenef) || porCod.get(e.codBenef.slice(0, 11)) || [];
    if (achados.some((l) => l.status === "estorno")) return; // já lançado na planilha
    const ref = achados.find((l) => l.fonte !== "vit_pim" && l.fonte !== "vit_ind") || achados[0];
    // sem lançamento: Pgtos 150% (contrato -> vendedor) e LIVRO 2025 (empresa, 5 primeiros dígitos)
    let dono: Dono | undefined;
    if (!ref && extra) {
      // ordem: usuário no analítico das notas -> contrato na Pgtos 150% -> empresa no analítico -> empresa no LIVRO 2025
      const cu = extra.usuarios.get(e.codBenef);
      const cv = extra.contratoVend.get(e.codBenef.slice(0, 11));
      const ce = extra.empresasVend.get(e.codBenef.slice(0, 5));
      dono = (cu && extra.porCodVend.get(cu)) || (cv && extra.porCodVend.get(cv)) || (ce && extra.porCodVend.get(ce)) || extra.empresas.get(e.codBenef.slice(0, 5)) || undefined;
      if (!dono && cv) dono = { vendedor: "", codVendedor: cv, supervisor: "" };
    }
    const pim = e.tipo.includes("PIM") || e.tipo.includes("MPE");
    // sem lançamento: o tipo do portal (PIM HAPVIDA, MPE...) diz se é empresa; fora de SP vira "PIM", não Individual
    const fonte: FonteKey = ref ? ref.fonte : e.codigo === "0241" ? (pim ? "pim_sp" : "ind_sp") : pim ? "pim_ne" : "ind_ne";
    const dt = e.dtCancelamento || e.dtCadastro;
    out.push({
      id: `est${i}`,
      fonte,
      contrato: e.codBenef,
      cliente: ref?.cliente || e.beneficiario,
      empresa: ref?.empresa || "",
      cpf: ref?.cpf || "",
      vendedor: ref?.vendedor || dono?.vendedor || "",
      codVendedor: ref?.codVendedor || dono?.codVendedor || "",
      supervisor: ref?.supervisor || norm(dono?.supervisor) || "SEM SUPERVISOR",
      filial: ref?.filial || e.codigo,
      parcela: "",
      percentual: "",
      valorBase: e.mensalidade,
      valor: e.desconto,
      valorPago: 0,
      dataVenda: dt,
      mes: dt.slice(0, 7),
      dataPgto: "",
      dataPrevista: "",
      status: "estorno",
      statusTexto: `Estorno Hapvida · lote ${e.lote}`,
      repique: false,
      parcela2: "nao_prevista",
      parcela3: "nao_prevista",
    });
  });
  return out;
}

export function montarAdiantamento(rows: string[][], fonte: FonteKey): Lancamento[] {
  if (rows.length < 2) return [];
  const col = colunas(rows[0]);
  const out: Lancamento[] = [];
  rows.slice(1).forEach((r, n) => {
    const g = col(r);
    const vendedor = g("VENDEDOR");
    if (!vendedor || vendedor.startsWith("#")) return;
    if (norm(g("REPIQUE")).startsWith("S")) return;
    const cheio = parseNum(g("VL PAGO") || g("VL TOTAL"));
    const metade = fonte === "pim_sp" ? parseNum(g("50%")) : 0;
    const valor = metade > 0 ? metade : cheio;
    if (!valor) return;
    // DATA DE PGTO = data lançada/programada no sistema; se ainda não chegou, está "a pagar"
    const dt = parseData(g("DATA DE PGTO"));
    const pago = !!dt && dt <= hojeISO();
    out.push({
      id: `${fonte}${n + 2}`,
      fonte,
      contrato: g("CD USUARIO"),
      cliente: g("NM USUARIO"),
      empresa: fonte === "pim_sp" ? g("NM USUARIO") : "",
      cpf: "",
      vendedor,
      codVendedor: "",
      supervisor: norm(g("SUPERVISOR")),
      filial: "NDI SP",
      parcela: "",
      percentual: metade > 0 ? "50%" : "100%",
      valorBase: cheio,
      valor,
      valorPago: pago ? valor : 0,
      dataVenda: dt,
      mes: dt.slice(0, 7),
      dataPgto: pago ? dt : "",
      dataPrevista: pago ? "" : dt,
      status: pago ? "pago" : "programado",
      statusTexto: metade > 0 ? "50%" : "100%",
      repique: false,
      parcela2: "nao_prevista",
      parcela3: "nao_prevista",
    });
  });
  return out;
}

// ======================= carga + cache =======================

// pimInfo: aba PIM (só informação das notas, não é pagamento) — usada nas análises de repique / sem adesão
type Cache = { lancamentos: Lancamento[]; pimInfo: Lancamento[]; periciaInfo: Lancamento[]; mpeInfo?: Lancamento[]; contratos150: Contrato150[]; atualizadoEm: Date; erros: string[]; tentarDepois?: number };
let cache: Cache | null = null;

// Apelidos de supervisor (aba "Apelidos" da planilha Acessos Painel):
// coluna A = nome como aparece nas planilhas, coluna B = nome único usado no painel.
let apelidos = new Map<string, string>();
export function apelidar(nome: string) {
  const n = norm(nome);
  return apelidos.get(n) || n;
}

let apelidosEm = 0;
/** Garante que os apelidos estão carregados (cache próprio, leve: só a aba Apelidos). */
export async function garantirApelidos() {
  if (isDemo || Date.now() - apelidosEm < config.cacheMinutos * 60_000) return;
  const m = await lerApelidos();
  if (m) apelidos = m;
  // se falhou, mantém os apelidos anteriores e tenta de novo em 30s
  apelidosEm = m ? Date.now() : Date.now() - config.cacheMinutos * 60_000 + 30_000;
}

async function lerApelidos(): Promise<Map<string, string> | null> {
  const m = new Map<string, string>();
  if (!config.acessosSheetId) return m;
  try {
    const [rows] = await batchGet(config.acessosSheetId, [`'Apelidos'!A2:B`]);
    for (const r of rows) {
      const de = norm(r[0]);
      const para = norm(r[1]);
      if (de && para) m.set(de, para);
    }
  } catch (e) {
    console.error("Falha lendo Apelidos:", e);
    return null;
  }
  return m;
}
let carregando: Promise<Cache> | null = null;

function letra(i: number) {
  let s = "";
  for (i = i + 1; i > 0; i = Math.floor((i - 1) / 26)) s = String.fromCharCode(65 + ((i - 1) % 26)) + s;
  return s;
}

/**
 * Lê só as colunas usadas pelo painel (achadas pelo nome do cabeçalho), de várias abas da
 * mesma planilha, em apenas 2 pedidos ao Google (cabeçalhos + colunas). Isso economiza a cota
 * de leituras por minuto do Google e deixa a carga bem mais leve.
 */
/** Para achar o dono dos estornos sem lançamento: Pgtos 150% + LIVRO 2025 (precisa estar compartilhado com a conta do painel). */
async function donosExtra(p150: string[][], lancamentos: Lancamento[]): Promise<DonosExtra> {
  const contratoVend = new Map<string, string>();
  if (p150.length > 1) {
    const col = colunas(p150[0]);
    for (const r of p150.slice(1)) {
      const g = col(r);
      const k = String(g("Contrato") || "").trim().toUpperCase().slice(0, 11);
      const cv = String(g("Cod. Vendedor") || "").trim();
      if (k && cv) contratoVend.set(k, cv);
    }
  }
  const porCodVend = new Map<string, Dono>();
  for (const l of lancamentos) if (l.codVendedor && l.vendedor && !porCodVend.has(l.codVendedor)) porCodVend.set(l.codVendedor, { vendedor: l.vendedor, codVendedor: l.codVendedor, supervisor: l.supervisor });
  const empresas = new Map<string, Dono>();
  // cópia enviada manualmente (data/livro.json): LIVRO 2025 + relatórios analíticos das notas (jul-set/2026)
  for (const [cod, [vendedor, codVendedor, supervisor]] of Object.entries(livro.empresas as Record<string, string[]>)) empresas.set(cod, { vendedor, codVendedor, supervisor });
  for (const [cv, [vendedor, supervisor]] of Object.entries(livro.vendedores as Record<string, string[]>)) if (!porCodVend.has(cv)) porCodVend.set(cv, { vendedor, codVendedor: cv, supervisor });
  const usuarios = new Map(Object.entries(livro.usuarios as Record<string, string>));
  const empresasVend = new Map(Object.entries(livro.empresasVend as Record<string, string>));
  if (config.livroSheetId) {
    // planilha "PIM ESPELHO LIVRO 2023/2024/2025" (sempre atualizada): Página1 = 2023/24, Página2 = 2025 em diante,
    // colunas A = código da empresa (5 dígitos), O = cód. digitado (vendedor), P = vendedor, Q = salão; DADOS = vendedores
    try {
      const [p1, p2, dadosVend] = await batchGet(config.livroSheetId, ["'Página1'!A2:Q", "'Página2'!A2:Q", "'DADOS'!A2:C"]);
      for (const r of dadosVend) {
        const cv = String(r[1] || "").trim();
        if (/^\d+$/.test(cv) && !porCodVend.has(cv)) porCodVend.set(cv, { vendedor: String(r[0] || "").trim(), codVendedor: cv, supervisor: String(r[2] || "").trim() });
      }
      for (const r of [...p1, ...p2]) {
        const cod = String(r[0] || "").trim().toUpperCase();
        const vendedor = String(r[15] || "").trim();
        if (cod.length !== 5 || cod === "COD" || !vendedor) continue;
        const cv = String(r[14] || "").trim();
        // supervisor atual do vendedor; se não achar, o salão anotado no livro
        empresas.set(cod, { vendedor, codVendedor: cv, supervisor: porCodVend.get(cv)?.supervisor || String(r[16] || "").trim() });
      }
    } catch (e) {
      console.error("PIM ESPELHO LIVRO não pôde ser lido (compartilhe com a conta do painel):", e);
    }
  }
  return { contratoVend, porCodVend, empresas, usuarios, empresasVend };
}

async function lerAbasColunas(sheetId: string, specs: { aba: string; nomes: string[] }[], erros: string[]): Promise<string[][][]> {
  try {
    const cabs = await batchGet(sheetId, specs.map((sp) => `'${sp.aba}'!1:1`));
    const planos = specs.map((sp, k) => {
      const header = cabs[k]?.[0] || [];
      const usados: number[] = [];
      for (const nome of sp.nomes) {
        const i = header.findIndex((h) => norm(h) === norm(nome));
        if (i >= 0 && !usados.includes(i)) usados.push(i);
      }
      return { header, usados };
    });
    const ranges = planos.flatMap((p, k) => p.usados.map((i) => `'${specs[k].aba}'!${letra(i)}2:${letra(i)}`));
    const cols = ranges.length ? await batchGet(sheetId, ranges, "COLUMNS") : [];
    let pos = 0;
    return planos.map((p) => {
      const dados = p.usados.map(() => ((cols[pos++] || [])[0] || []) as string[]);
      if (!p.usados.length) return [];
      const n = Math.max(0, ...dados.map((c) => c.length));
      const linhas: string[][] = [p.usados.map((i) => p.header[i])];
      for (let r = 0; r < n; r++) linhas.push(dados.map((c) => c[r] ?? ""));
      return linhas;
    });
  } catch (e) {
    console.error(`Falha lendo abas ${specs.map((sp) => sp.aba).join(", ")}:`, e);
    erros.push(`Não foi possível ler as abas: ${specs.map((sp) => sp.aba).join(", ")}.`);
    return specs.map(() => []);
  }
}

const COL_PAGAMENTOS = ["Transferencia", "Data Status", "Supervisor", "Valor Vendedor", "Filial", "Auditoria", "Cod. Vendedor", "Vendedor", "Status", "Valor Contrato", "Data Solicitação", "Contrato", "Cliente", "Repique", "%", "Ref", "Vencimento"];
const COL_PGTOS150 = ["Contrato", "Cod. Vendedor", "2ª PARCELA", "VALOR 2", "3ª PARCELA", "VALOR 3", "Status 2ª", "Status 3ª", "Data Venda", "CPF",
  "Cliente", "Vendedor", "Supervisor", "Filial", "Valor Contrato", "%", "DT. PGTO 1ª", "PERIODO 2", "DT. PGTO 2ª", "PERIODO 3", "DT. PGTO 3ª", "4ª PARCELA", "PERIODO 4"];
const COL_NDI = ["VENDEDOR", "CD USUARIO", "STATUS DE PGTO", "STATUS PG", "VENCIMENTO", "VL COMISSAO", "VL PAGO", "EMPRESA", "NM USUARIO", "CD VENDEDOR", "SUPERVISOR", "FILIAL", "PARCELA", "%", "VL BASE", "DATA DE PGTO", "DT PG 8ª", "REPIQUE/USUARIO ANT."];
const COL_MPE = [...COL_NDI, "CD EMPRESA"];
const COL_ADT = ["SUPERVISOR", "VENDEDOR", "CD USUARIO", "NM USUARIO", "VL PAGO", "VL TOTAL", "50%", "REPIQUE", "DATA DE PGTO"];

async function carregar(): Promise<Cache> {
  if (isDemo) return { lancamentos: gerarDemo(), pimInfo: [], periciaInfo: [], contratos150: [], atualizadoEm: new Date(), erros: [] };
  const erros: string[] = [];
  const v = config.vendasSheetId;
  const s = config.ndiSheetId;
  const [mapaApelidos, est, [pag, p150], [pim, vpim, vind, apim, aind, per], [mpe]] = await Promise.all([
    lerApelidos(),
    getEstornos().catch(() => ({ estornos: [] as EstornoHap[] })),
    lerAbasColunas(v, [
      { aba: config.abaPagamentos, nomes: COL_PAGAMENTOS },
      { aba: config.abaPgtos150, nomes: COL_PGTOS150 },
    ], erros),
    lerAbasColunas(s, [
      { aba: config.abaPim, nomes: COL_NDI },
      { aba: config.abaVitPim, nomes: COL_NDI },
      { aba: config.abaVitInd, nomes: COL_NDI },
      { aba: config.abaAdtPim, nomes: COL_ADT },
      { aba: config.abaAdtInd, nomes: COL_ADT },
      { aba: config.abaPericia, nomes: COL_NDI },
    ], erros),
    // PME SP em leitura separada: se a aba mudar de nome, as outras de SP continuam aparecendo
    lerAbasColunas(s, [{ aba: config.abaMpe, nomes: COL_MPE }], []),
  ]);
  const mpeTodos = montarMpe(mpe);
  const lancamentos = [
    ...montarPagamentos(pag, p150),
    ...montarAdiantamento(apim, "pim_sp"),
    // PME SP: só a 1ª parcela é adesão; da 2ª em diante vai para a tela de Confirmação (mpeInfo)
    ...mpeTodos.filter((l) => !(parseInt(l.parcela, 10) > 1)),
    ...montarAdiantamento(aind, "ind_sp"),
    ...montarNdi(vpim, "vit_pim"),
    ...montarNdi(vind, "vit_ind"),
  ];
  if (mapaApelidos) {
    apelidos = mapaApelidos;
    apelidosEm = Date.now();
  }
  const pimInfo = montarNdi(pim, "pim_sp");
  marcarParcelasPim(lancamentos, pimInfo);
  marcarBeneficiariosPim(lancamentos, pimInfo);
  // estornos que vêm direto do Portal de Comissão da Hapvida
  lancamentos.push(...montarEstornosHap(est.estornos, lancamentos, pimInfo, est.estornos.length ? await donosExtra(p150, lancamentos) : undefined));
  lancamentos.sort((a, b) => vitalicioPorUltimo(a.fonte) - vitalicioPorUltimo(b.fonte) || b.dataVenda.localeCompare(a.dataVenda));
  const periciaInfo = montarNdi(per, "ind_sp");
  const contratos150 = montarContratos150(p150);
  const mpeInfo = mpeTodos;
  for (const l of [...lancamentos, ...pimInfo, ...periciaInfo, ...contratos150, ...mpeInfo.filter((l) => parseInt(l.parcela, 10) > 1)]) l.supervisor = apelidar(l.supervisor);
  return { lancamentos, pimInfo, periciaInfo, mpeInfo, contratos150, atualizadoEm: new Date(), erros };
}

/** Pgtos 150% inteira (a partir de 2024), para as telas de confirmação e inadimplência. */
function montarContratos150(p150: string[][]): Contrato150[] {
  if (p150.length < 2) return [];
  const col = colunas(p150[0]);
  const out: Contrato150[] = [];
  for (const r of p150.slice(1)) {
    const c = montarContrato150(col(r), parseNum, parseData, norm);
    if (c && c.dataVenda >= "2024-01-01") out.push(c);
  }
  return out;
}

// ---- fotografia no Vercel Blob (servidor novo abre rápido, sem ler todas as planilhas) ----
/** Troque a versão quando mudar o formato dos lançamentos, para um servidor novo não abrir com a fotografia antiga. */
const SNAP_DADOS = "dados-v3";
type SnapDados = { lancamentos: Lancamento[]; pimInfo: Lancamento[]; periciaInfo?: Lancamento[]; mpeInfo?: Lancamento[]; contratos150?: Contrato150[]; atualizadoEm: string };
let iniciando: Promise<void> | null = null;
async function iniciarDoSnapshot() {
  if (cache || isDemo) return;
  if (!iniciando)
    iniciando = (async () => {
      const s = await lerSnapshot<SnapDados>(SNAP_DADOS);
      if (s?.lancamentos?.length && !cache) cache = { lancamentos: s.lancamentos, pimInfo: s.pimInfo || [], periciaInfo: s.periciaInfo || [], mpeInfo: s.mpeInfo || [], contratos150: s.contratos150 || [], atualizadoEm: new Date(s.atualizadoEm), erros: [] };
    })().finally(() => (iniciando = null));
  await iniciando;
}
/** Grava a fotografia dos dados atuais (usada pela atualização automática). */
export async function salvarSnapshotDados() {
  if (cache && !cache.erros.length && cache.lancamentos.length)
    await salvarSnapshot(SNAP_DADOS, { lancamentos: cache.lancamentos, pimInfo: cache.pimInfo, periciaInfo: cache.periciaInfo, mpeInfo: cache.mpeInfo, contratos150: cache.contratos150, atualizadoEm: cache.atualizadoEm.toISOString() } satisfies SnapDados);
}

export async function getDados(forcar = false): Promise<Cache> {
  if (!cache && !forcar) await iniciarDoSnapshot();
  const validade = config.cacheMinutos * 60_000;
  const valeAte = cache ? (cache.tentarDepois ?? cache.atualizadoEm.getTime() + validade) : 0;
  if (cache && Date.now() < valeAte && !forcar) return cache;
  if (!carregando) {
    carregando = carregar()
      .then((c) => {
        if (c.erros.length) {
          // falhou: mantém os últimos dados bons (sem aviso) e tenta de novo em 30s
          if (cache && cache.lancamentos.length) return (cache = { ...cache, tentarDepois: Date.now() + 30_000 });
          c.tentarDepois = Date.now() + 30_000;
        }
        cache = c;
        if (!c.erros.length && !forcar) emSegundoPlano(salvarSnapshotDados()); // a automática grava ela mesma
        return c;
      })
      .finally(() => (carregando = null));
  }
  if (cache && !forcar) return cache; // devolve o último enquanto atualiza em segundo plano
  return carregando;
}
