import "server-only";
import bcrypt from "bcryptjs";
import { SignJWT, jwtVerify } from "jose";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { config, isDemo } from "./config";
import { batchGet, updateRange } from "./sheets";
import { norm } from "./data";
import { acharVendedor, salvarSenhaVendedor, soCpf } from "./vendedores";
import { VEND_DEMO } from "./fake";

export type Perfil = "master" | "gerente" | "supervisor" | "cobranca" | "vendedor"; // vendedor: entra com o CPF e vê só as próprias vendas; gerente: vê as equipes dos supervisores dele; cobranca: todas as equipes, só nas telas de cobrança
export type Usuario = {
  login: string;
  nome: string;
  perfil: Perfil;
  supervisores: string[]; // nomes exatamente como na coluna "Supervisor" da planilha
  senhaHash: string;
  ativo: boolean;
  trocarSenha: boolean; // precisa criar a própria senha no próximo acesso
  linha?: number; // linha na aba Usuarios
  codigos?: string[]; // vendedor: seus códigos de vendedor
  nomesVend?: string[]; // vendedor: seus nomes como aparecem nas planilhas (normalizados)
  telas?: Tela[]; // acesso restrito (aba "Acesso restrito"): só estas telas
  semEstorno?: boolean; // acesso restrito: sem os estornos
  soParcela1?: boolean; // acesso restrito: só a 1ª parcela (sem 2ª, 3ª etc.)
  demo?: boolean; // perfil "VENDEDOR DEMO": dados do vendedor com nomes, códigos e valores fictícios (apresentações)
  tirarVend?: string[]; // aba "Ajuste de equipe": vendedores (nome normalizado) que saem da visão deste login
  incluirVend?: string[]; // aba "Ajuste de equipe": vendedores que entram na visão deste login (de outra equipe)
  ocultar?: string[]; // aba "Ocultar lançamento": contratos/usuários (código) que não aparecem para este login
};
export type Sessao = Omit<Usuario, "senhaHash" | "linha">;

const COOKIE = "sessao";
const segredo = () => new TextEncoder().encode(config.sessionSecret);

// ---------- usuários ----------

const demoUsuarios: Usuario[] = [
  { login: "master", nome: "Controle (Master)", perfil: "master", supervisores: [], senhaHash: bcrypt.hashSync("demo123", 8), ativo: true, trocarSenha: false },
  { login: "estrelas", nome: "Supervisor Estrelas", perfil: "supervisor", supervisores: ["ESTRELAS"], senhaHash: bcrypt.hashSync("demo123", 8), ativo: true, trocarSenha: false },
];

let cacheUsuarios: { lista: Usuario[]; em: number } | null = null;

function masterFixo(): Usuario | null {
  if (!config.masterLogin) return null;
  const hash = config.masterPasswordHash || (config.masterPassword ? bcrypt.hashSync(config.masterPassword, 8) : "");
  if (!hash) return null;
  return { login: config.masterLogin, nome: "Master", perfil: "master", supervisores: [], senhaHash: hash, ativo: true, trocarSenha: false };
}

export async function listarUsuarios(forcar = false): Promise<Usuario[]> {
  if (isDemo) return demoUsuarios;
  if (!forcar && cacheUsuarios && Date.now() - cacheUsuarios.em < 5 * 60_000) return cacheUsuarios.lista;
  let lista: Usuario[] = [];
  if (config.acessosSheetId) {
    let rows: string[][];
    try {
      [rows] = await batchGet(config.acessosSheetId, [`'${config.abaUsuarios}'!A2:G`]);
    } catch (e) {
      // se o Google falhar, não derruba quem já está logado: usa a última lista conhecida
      console.error("Falha lendo Usuarios:", e);
      if (cacheUsuarios) {
        cacheUsuarios.em = Date.now() - 4 * 60_000; // tenta de novo em ~1 min
        return cacheUsuarios.lista;
      }
      return [];
    }
    lista = rows
      .map((r, i) => ({ r, i, pf: norm(r[2]) }))
      .map(({ r, i, pf }) => ({ r, i, pf, vend: /^VENDEDOR/.test(pf) }))
      .map(({ r, i, pf, vend }) => ({
        login: String(r[0] || "").trim().toLowerCase(),
        nome: String(r[1] || "").trim(),
        perfil: (pf === "MASTER" ? "master" : pf === "GERENTE" ? "gerente" : /COBRAN/.test(pf) ? "cobranca" : vend ? "vendedor" : "supervisor") as Perfil,
        supervisores: vend ? [] : String(r[3] || "").split(/[;,]/).map(norm).filter(Boolean),
        // perfil VENDEDOR cadastrado aqui (ex.: acesso de teste): coluna D = códigos e/ou nomes do vendedor
        ...(vend
          ? (() => {
              const itens = String(r[3] || "").split(/[;,]/).map((x) => x.trim()).filter(Boolean);
              return { codigos: itens.filter((x) => /^\d+$/.test(x)), nomesVend: itens.filter((x) => !/^\d+$/.test(x)).map(norm) };
            })()
          : {}),
        senhaHash: String(r[4] || "").trim(),
        ativo: norm(r[5] || "SIM") !== "NAO",
        trocarSenha: norm(r[6]) === "SIM",
        linha: i + 2,
        ...(vend && /DEMO/.test(pf) ? { demo: true } : {}),
      }))
      .filter((u) => u.login);
  }
  cacheUsuarios = { lista, em: Date.now() };
  return lista;
}

// cada servidor guarda a lista de usuários por 5 min; quando algo não bate (usuário novo,
// senha recém-trocada), relê a planilha na hora — no máximo uma vez a cada 10 s
let ultimaReleitura = 0;
async function acharUsuario(login: string, forcar = false): Promise<Usuario | null> {
  const l = login.trim().toLowerCase();
  const fixo = masterFixo();
  if (fixo && fixo.login === l) return fixo;
  const podeForcar = forcar && Date.now() - ultimaReleitura > 10_000;
  if (podeForcar) ultimaReleitura = Date.now();
  const lista = await listarUsuarios(podeForcar);
  const u = lista.find((x) => x.login === l);
  if (u) return u;
  // vendedor: entra com o CPF
  const v = await acharVendedor(l, podeForcar);
  if (!v) return null;
  return { login: v.cpf, nome: v.nome, perfil: "vendedor", supervisores: [], codigos: v.codigos, nomesVend: v.nomes, senhaHash: v.senhaHash, ativo: v.ativo, trocarSenha: v.trocarSenha };
}

export async function verificarLogin(login: string, senha: string): Promise<Usuario | null> {
  const confere = async (u: Usuario | null) => !!u && u.ativo && !!u.senhaHash && (await bcrypt.compare(senha, u.senhaHash));
  let u = await acharUsuario(login);
  if (await confere(u)) return u;
  u = await acharUsuario(login, true); // a senha pode ter sido trocada em outro servidor
  return (await confere(u)) ? u : null;
}

export async function salvarUsuario(dados: {
  login: string;
  nome: string;
  perfil: Perfil;
  supervisores: string[];
  senha?: string;
  ativo: boolean;
  trocarSenha?: boolean; // padrão: senha definida pelo master obriga a pessoa a trocar no 1º acesso
}) {
  if (isDemo) {
    const existente = demoUsuarios.find((u) => u.login === dados.login);
    const senhaHash = dados.senha ? bcrypt.hashSync(dados.senha, 10) : existente?.senhaHash || "";
    const novo = { ...dados, senhaHash, trocarSenha: dados.senha ? dados.trocarSenha ?? true : existente?.trocarSenha ?? false };
    if (existente) Object.assign(existente, novo);
    else demoUsuarios.push(novo);
    return;
  }
  if (!config.acessosSheetId) throw new Error("ACESSOS_SHEET_ID não configurado.");
  const lista = await listarUsuarios(true);
  const existente = lista.find((u) => u.login === dados.login);
  const senhaHash = dados.senha ? await bcrypt.hash(dados.senha, 10) : existente?.senhaHash || "";
  if (!senhaHash) throw new Error("Defina uma senha para o novo usuário.");
  const linha = [
    dados.login,
    dados.nome,
    dados.perfil === "master" ? "MASTER" : dados.perfil === "gerente" ? "GERENTE" : dados.perfil === "cobranca" ? "COBRANCA" : dados.perfil === "vendedor" ? (existente?.demo ? "VENDEDOR DEMO" : "VENDEDOR") : "SUPERVISOR",
    (dados.perfil === "vendedor" && existente ? [...(existente.codigos || []), ...(existente.nomesVend || [])] : dados.supervisores).join(", "),
    senhaHash,
    dados.ativo ? "SIM" : "NAO",
    (dados.senha ? dados.trocarSenha ?? true : existente?.trocarSenha) ? "SIM" : "NAO",
  ];
  if (existente?.linha) {
    await updateRange(config.acessosSheetId, `'${config.abaUsuarios}'!A${existente.linha}:G${existente.linha}`, [linha]);
  } else {
    // grava na 1ª linha livre, sempre a partir da coluna A (o "append" do Google se perdia com linhas em branco
    // no meio da aba e jogava o usuário novo para a coluna E)
    const [todas] = await batchGet(config.acessosSheetId, [`'${config.abaUsuarios}'!A1:K`]);
    const prox = todas.length + 1;
    await updateRange(config.acessosSheetId, `'${config.abaUsuarios}'!A${prox}:G${prox}`, [linha]);
  }
  cacheUsuarios = null;
}

/** A própria pessoa troca a senha (pede a senha atual). */
export async function trocarMinhaSenha(login: string, atual: string, nova: string): Promise<string | null> {
  let u = await acharUsuario(login);
  if (u && u.linha && !(await bcrypt.compare(atual, u.senhaHash))) u = await acharUsuario(login, true); // lista deste servidor pode estar velha
  if (u?.perfil === "vendedor" && !u.linha && !(await bcrypt.compare(atual, u.senhaHash))) u = await acharUsuario(login, true);
  if (!u || (!u.linha && u.perfil !== "vendedor")) return "Este login não pode trocar a senha por aqui.";
  if (!(await bcrypt.compare(atual, u.senhaHash))) return "A senha atual está incorreta.";
  if (nova.length < 6) return "A nova senha precisa ter pelo menos 6 caracteres.";
  if (nova === atual) return "A nova senha precisa ser diferente da atual.";
  if (/^(123456|1234567|12345678|654321|000000|111111)$/.test(nova)) return "Escolha uma senha menos óbvia.";
  if (u.perfil === "vendedor" && !u.linha) {
    if (soCpf(nova) === u.login) return "A senha não pode ser o seu CPF.";
    await salvarSenhaVendedor(u.login, u.nome, nova);
  } else await salvarUsuario({ login: u.login, nome: u.nome, perfil: u.perfil, supervisores: u.supervisores, senha: nova, ativo: u.ativo, trocarSenha: false });
  // a sessão passa a dizer "já trocou": outro servidor com a lista antiga não manda de volta para a troca de senha
  await criarSessao({ ...u, trocarSenha: false }, true);
  return null;
}

// ---------- sessão ----------

export async function criarSessao(u: Usuario, senhaTrocada = false) {
  const s = { login: u.login, nome: u.nome, perfil: u.perfil, supervisores: u.supervisores, ativo: u.ativo, ...(senhaTrocada ? { senhaOk: true } : {}) };
  const token = await new SignJWT(s as unknown as Record<string, unknown>)
    .setProtectedHeader({ alg: "HS256" })
    .setIssuedAt()
    .setExpirationTime("12h")
    .sign(segredo());
  (await cookies()).set(COOKIE, token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: 60 * 60 * 12,
  });
}

export async function encerrarSessao() {
  (await cookies()).delete(COOKIE);
}

/** Lê a sessão e confere na lista de usuários (assim desativar/alterar vale na hora). */
export async function getSessao(): Promise<Sessao | null> {
  const token = (await cookies()).get(COOKIE)?.value;
  if (!token) return null;
  try {
    const { payload } = await jwtVerify(token, segredo());
    const login = String(payload.login);
    const u = (await acharUsuario(login)) || (await acharUsuario(login, true)); // usuário recém-criado
    if (!u || !u.ativo) return null;
    // vendedor com a senha resetada (volta à padrão) depois deste login: a sessão antiga cai.
    // relê a planilha antes, porque este servidor pode só estar com a lista velha logo depois da troca.
    if (u.perfil === "vendedor" && !u.linha && u.trocarSenha && payload.senhaOk) {
      const v = await acharVendedor(login, true);
      if (!v || v.trocarSenha) return null;
    }
    const trocarSenha = u.trocarSenha && !payload.senhaOk;
    const r = (await restricoes()).get(u.login);
    const aj = u.perfil === "supervisor" || u.perfil === "gerente" ? (await ajustesEquipe()).get(u.login) : undefined;
    const oc = (await ocultos()).get(chaveLogin(u.login));
    return { login: u.login, nome: u.demo ? VEND_DEMO.nome : u.nome, perfil: u.perfil, supervisores: u.supervisores, ativo: u.ativo, trocarSenha, codigos: u.codigos, nomesVend: u.nomesVend, ...(u.demo ? { demo: true } : {}), ...(r ? { telas: r.telas, semEstorno: r.semEstorno, soParcela1: r.soParcela1 } : {}), ...(aj ? { tirarVend: aj.tirar, incluirVend: aj.incluir } : {}), ...(oc ? { ocultar: oc } : {}) };
  } catch {
    return null;
  }
}

export async function exigirSessao(): Promise<Sessao> {
  const s = await getSessao();
  if (!s) redirect("/login");
  if (s.trocarSenha) redirect("/senha");
  return s;
}

// telas de cada perfil (master vê todas; gerente e supervisor, todas menos Controle de Relatórios e Acessos)
export type Tela = "pagamentos" | "confirmacao" | "inadimplencia" | "producao" | "andamento" | "auditoria" | "estornos" | "conferencia" | "acessos";
const TELAS_COBRANCA: Tela[] = ["confirmacao", "inadimplencia", "andamento", "auditoria", "conferencia", "estornos"];
const TELAS_VENDEDOR: Tela[] = ["pagamentos", "producao", "confirmacao", "inadimplencia", "auditoria"];
// ---------- acesso restrito (aba "Acesso restrito" do Acessos Painel) ----------
// A = login ou CPF, B = nome, C = telas liberadas (ex.: "Adesões, Produção"), D = sem estornos (SIM/NAO),
// E = só a 1ª parcela (SIM/NAO; vazio = SIM).
// Para quem tem informações diferentes do resto (corretoras parceiras etc.).
const ABA_RESTRITO = "Acesso restrito";
const TELA_POR_NOME: Record<string, Tela> = {
  ADESOES: "pagamentos", PAGAMENTOS: "pagamentos", PRODUCAO: "producao", CONFIRMACAO: "confirmacao",
  INADIMPLENCIA: "inadimplencia", ANDAMENTO: "andamento", "EM ANDAMENTO": "andamento", AUDITORIA: "auditoria", ESTORNOS: "estornos",
};
type Restricao = { telas: Tela[]; semEstorno: boolean; soParcela1: boolean };
let cacheRestr: { mapa: Map<string, Restricao>; em: number } | null = null;
async function restricoes(): Promise<Map<string, Restricao>> {
  if (isDemo || !config.acessosSheetId) return new Map();
  if (cacheRestr && Date.now() - cacheRestr.em < 5 * 60_000) return cacheRestr.mapa;
  try {
    const [rows] = await batchGet(config.acessosSheetId, [`'${ABA_RESTRITO}'!A2:E`]);
    const mapa = new Map<string, Restricao>();
    for (const r of rows) {
      const bruto = String(r[0] || "").trim();
      if (!bruto) continue;
      const chave = /^[\d.\-\s]+$/.test(bruto) && soCpf(bruto) ? soCpf(bruto) : bruto.toLowerCase();
      const telas = String(r[2] || "").split(/[;,]/).map((x) => TELA_POR_NOME[norm(x)]).filter(Boolean);
      mapa.set(chave, { telas: telas.length ? telas : ["pagamentos", "producao"], semEstorno: norm(r[3] || "SIM") !== "NAO", soParcela1: norm(r[4] || "SIM") !== "NAO" });
    }
    cacheRestr = { mapa, em: Date.now() };
  } catch (e) {
    console.error("Falha lendo aba Acesso restrito:", e);
    if (!cacheRestr) return new Map();
  }
  return cacheRestr.mapa;
}

// ---------- lançamentos escondidos de um login (aba "Ocultar lançamento" do Acessos Painel) ----------
// A = login ou CPF, B = contrato / código do usuário (como aparece no painel), C = motivo.
// O lançamento continua nas planilhas e para todos os outros acessos; só some da visão desse login.
const ABA_OCULTAR = "Ocultar lançamento";
const chaveLogin = (l: string) => { const t = String(l || "").trim().toLowerCase(); const d = t.replace(/\D/g, ""); return d.length === 11 && /^[\d.\-\s]+$/.test(t) ? d : t; };
let cacheOcultar: { mapa: Map<string, string[]>; em: number } | null = null;
async function ocultos() {
  if (isDemo || !config.acessosSheetId) return new Map<string, string[]>();
  if (cacheOcultar && Date.now() - cacheOcultar.em < 5 * 60_000) return cacheOcultar.mapa;
  try {
    const [rows] = await batchGet(config.acessosSheetId, [`'${ABA_OCULTAR}'!A2:B`]);
    const mapa = new Map<string, string[]>();
    for (const r of rows) {
      const login = chaveLogin(r[0] || "");
      const cod = String(r[1] || "").trim().toUpperCase();
      if (!login || !cod) continue;
      mapa.set(login, [...(mapa.get(login) || []), cod]);
    }
    cacheOcultar = { mapa, em: Date.now() };
  } catch {
    if (!cacheOcultar) cacheOcultar = { mapa: new Map(), em: Date.now() };
  }
  return cacheOcultar.mapa;
}

// ---------- ajuste de equipe (aba "Ajuste de equipe" do Acessos Painel) ----------
// A = login do supervisor/gerente, B = nome completo do vendedor (como nas vendas), C = TIRAR ou INCLUIR.
// TIRAR: as vendas desse vendedor somem da visão desse login. INCLUIR: aparecem nela (mesmo sendo de outra equipe).
// Não muda nada nas planilhas nem nos outros acessos.
const ABA_AJUSTE = "Ajuste de equipe";
let cacheAjuste: { mapa: Map<string, { tirar: string[]; incluir: string[] }>; em: number } | null = null;
async function ajustesEquipe() {
  if (isDemo || !config.acessosSheetId) return new Map<string, { tirar: string[]; incluir: string[] }>();
  if (cacheAjuste && Date.now() - cacheAjuste.em < 5 * 60_000) return cacheAjuste.mapa;
  try {
    const [rows] = await batchGet(config.acessosSheetId, [`'${ABA_AJUSTE}'!A2:C`]);
    const mapa = new Map<string, { tirar: string[]; incluir: string[] }>();
    for (const r of rows) {
      const login = String(r[0] || "").trim().toLowerCase();
      const vend = norm(r[1] || "");
      if (!login || !vend) continue;
      const a = mapa.get(login) || { tirar: [], incluir: [] };
      (/INCLU/.test(norm(r[2] || "")) ? a.incluir : a.tirar).push(vend);
      mapa.set(login, a);
    }
    cacheAjuste = { mapa, em: Date.now() };
  } catch {
    // aba ainda não existe (ou falhou a leitura): sem ajustes
    if (!cacheAjuste) cacheAjuste = { mapa: new Map(), em: Date.now() };
  }
  return cacheAjuste.mapa;
}

export function podeVer(s: Sessao, t: Tela) {
  if (s.telas && !s.telas.includes(t)) return false;
  if (s.perfil === "master") return true;
  if (s.perfil === "cobranca") return TELAS_COBRANCA.includes(t);
  if (s.perfil === "vendedor") return TELAS_VENDEDOR.includes(t);
  return t !== "conferencia" && t !== "acessos";
}
export const inicio = (s: Sessao) => (s.perfil === "cobranca" ? "/confirmacao/indice" : "/");
export const nomePerfil = (p: Perfil) =>
  p === "master" ? "Master" : p === "gerente" ? "Gerente" : p === "cobranca" ? "Gerente de cobrança" : p === "vendedor" ? "Vendedor" : "Supervisor";

/** Exige login e acesso à tela; quem não tem vai para a tela inicial do seu perfil. */
export async function exigirTela(t: Tela): Promise<Sessao> {
  const s = await exigirSessao();
  if (!podeVer(s, t)) redirect(inicio(s));
  return s;
}

export async function exigirMaster(): Promise<Sessao> {
  const s = await exigirSessao();
  if (s.perfil !== "master") redirect("/");
  return s;
}
