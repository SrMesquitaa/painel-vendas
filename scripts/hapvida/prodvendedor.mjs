// Robô: Relatório de Produção por Vendedor (Plano Individual e Plano Empresa) do Controle de Relatórios (webhap),
// de todas as praças, num período (PV_INICIO / PV_FIM, dd/mm/aaaa; padrão: mês passado). Só LÊ.
// SONDAR=1: mostra os campos dos dois formulários e as primeiras linhas de cada relatório (praça 156), sem gravar.
// Usa o segredo HAPVIDA_PRACAS (codigo;senha_portal[;senha_relatorios]) e manda o resultado ao painel.

const NOMES = {
  "194A": "RIBEIRAO PRETO", "1A58": "MINAS GERAIS", "1A5A": "NDI MINAS GERAIS", "47AA": "MANAUS", "49A8": "GOIANIA",
  "276": "AMELS NATAL", "2762": "AMELS BELEM", "2764": "AMELS PARAUAPEBAS", "2765": "AMELS SÃO LUIS", "2766": "AMELS TERESINA",
  "2767": "AMELS JOAO PESSOA", "2769": "AMELS MOSSORO", "2771": "AMELS CAMPINA GRANDE", "156": "AMELS MATRIZ", "9876": "VH AMELS",
  "735": "CONCEITO", "9050": "VH CONCEITO", "1061": "JUAZEIRO", "7452": "AMELS RECIFE", "9172": "PLENITUDE", "0241": "SP CAPITAL",
};
const BASE = "https://www.hapvida.com.br/pls/webhap/";
const PKG = "webNewControleRelatorio";
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130 Safari/537.36";
// O campo de data dos dois é o mês (mm/aaaa). No Plano Empresa o tipo de contrato precisa ser escolhido (1 = PIM, 2 = PME).
const RELS = [
  { tipo: "INDIVIDUAL", form: "AdmProdVendedor", fixos: {} },
  { tipo: "EMPRESA PIM", form: "AdmProdVendedorEmp", fixos: { vtpContrato: "1" } },
  { tipo: "EMPRESA PME", form: "AdmProdVendedorEmp", fixos: { vtpContrato: "2" } },
];

async function post(url, params, timeout = 600_000) {
  const res = await fetch(url, {
    method: "POST",
    body: new URLSearchParams(params),
    headers: { "Content-Type": "application/x-www-form-urlencoded", "User-Agent": UA },
    redirect: "follow",
    signal: AbortSignal.timeout(timeout),
  });
  return { url: res.url, html: new TextDecoder("latin1").decode(await res.arrayBuffer()) };
}
const ent = (s) => s.replace(/&nbsp;/gi, " ").replace(/&amp;/gi, "&").replace(/&lt;/gi, "<").replace(/&gt;/gi, ">").replace(/&quot;/gi, '"').replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)));
const texto = (h) => ent(h.replace(/<br\s*\/?>/gi, " ").replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ").trim();
function linhasTabela(html) {
  const out = [];
  for (const tr of html.match(/<tr[\s\S]*?<\/tr>/gi) || []) {
    const cels = (tr.match(/<t[dh][^>]*>[\s\S]*?<\/t[dh]>/gi) || []).map(texto);
    if (cels.length) out.push(cels);
  }
  return out;
}
const semZero = (s) => String(s).toUpperCase().replace(/^0+/, "");
const mascara = (s) => s.replace(/(pPessoa|pNoCache|pIdSessao)=\d+/gi, "$1=X");

async function login(codigo, senha) {
  const { url, html } = await post(BASE + "WebNewControleRelatorio.loginValidacao", { pArea: codigo, pLogin: "", pSenha: senha }, 60_000);
  const fonte = url + " " + html;
  const p = (k) => (fonte.match(new RegExp(`${k}=(\\d+)`)) || [])[1];
  const sess = { pPessoa: p("pPessoa"), pNoCache: p("pNoCache"), pIdSessao: p("pIdSessao") };
  if (!sess.pPessoa || !sess.pIdSessao) throw new Error("login recusado (confira a senha do Controle de Relatórios)");
  return sess;
}

/** Lê o formulário (action, campos com valor padrão, selects com a opção marcada ou a 1ª). */
function lerForm(h) {
  const acao = ((h.match(/<form[^>]*action=["']?([^"' >]+)/i) || [])[1] || "").replace(/^.*\./, "");
  const campos = [];
  for (const m of h.matchAll(/<input[^>]*>/gi)) {
    const tag = m[0];
    const nome = (tag.match(/name=["']?([^"' >]+)/i) || [])[1];
    if (!nome || /pPessoa|pNoCache|pIdSessao/i.test(nome)) continue;
    const tipo = ((tag.match(/type=["']?([^"' >]+)/i) || [])[1] || "text").toLowerCase();
    if (/button|submit|image|reset/.test(tipo)) continue;
    if ((tipo === "radio" || tipo === "checkbox") && !/checked/i.test(tag)) { if (!campos.some((c) => c.nome === nome)) campos.push({ nome, tipo, valor: null, opcoes: [] }); const c = campos.find((c) => c.nome === nome); c.opcoes.push((tag.match(/value=["']?([^"'>]*)/i) || [])[1] || ""); continue; }
    const valor = (tag.match(/value=["']?([^"'>]*)/i) || [])[1] || "";
    const ex = campos.find((c) => c.nome === nome);
    if (ex) { ex.valor = valor; ex.opcoes.push(valor); } else campos.push({ nome, tipo, valor, opcoes: [valor] });
  }
  for (const m of h.matchAll(/<select[^>]*name=["']?([^"' >]+)[^>]*>([\s\S]*?)<\/select>/gi)) {
    const ops = [...m[2].matchAll(/<option([^>]*)>([^<]*)/gi)].map((o) => ({ v: ((o[1].match(/value=["']?([^"' >]*)/i) || [])[1] ?? o[2].trim()), t: o[2].trim(), sel: /selected/i.test(o[1]) }));
    campos.push({ nome: m[1], tipo: "select", valor: (ops.find((o) => o.sel) || ops[0] || { v: "" }).v, opcoes: ops.map((o) => `${o.v}:${o.t}`) });
  }
  return { acao, campos };
}

/** Preenche: o 1º campo de data com o início, o 2º com o fim; o resto fica no padrão do formulário. */
function preencher(campos, inicio, fim, fixos = {}) {
  const p = {};
  const datas = campos.filter((c) => c.tipo !== "select" && (/dat|dt|ini|fim/i.test(c.nome) || /^\d{2}\/\d{2}\/\d{4}$/.test(c.valor || "")));
  for (const c of campos) p[c.nome] = c.valor ?? (c.opcoes[0] || "");
  if (datas[0]) p[datas[0].nome] = inicio;
  if (datas[1]) p[datas[1].nome] = fim;
  for (const [k, v] of Object.entries(fixos)) if (k in p) p[k] = v;
  for (const [k, v] of Object.entries(EXTRA)) if (k !== "datas" && k !== "praca") p[k] = v;
  return p;
}
const EXTRA = Object.fromEntries(String(process.env.PV_EXTRA || "").split(/[;&]/).map((x) => x.split("=")).filter((x) => x[0]).map(([k, v = ""]) => [k.trim(), v.trim()]));

async function umRelatorio(sess, codigo, rel, inicio, fim) {
  const { html: hf } = await post(BASE + `${PKG}.${rel.form}`, { ...sess }, 120_000);
  const f = lerForm(hf);
  if (!f.acao) throw new Error(`${rel.form}: formulário não encontrado (${texto(hf).slice(0, 120)})`);
  const params = preencher(f.campos, inicio, fim, rel.fixos);
  const { html } = await post(BASE + `${PKG}.${f.acao}`, { ...sess, ...params });
  return { f, params, html };
}

// ---------- principal ----------
const pracas = String(process.env.HAPVIDA_PRACAS || "").split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !l.startsWith("#"))
  .map((l) => { const [codigo = "", senha = "", senhaRel = ""] = l.split(";").map((x) => x.trim()); return { codigo: codigo.toUpperCase(), senha: senhaRel || senha }; })
  .filter((p) => p.codigo && p.senha);
if (!pracas.length) { console.error("HAPVIDA_PRACAS vazio."); process.exit(1); }

const dd = (d) => `${String(d.getDate()).padStart(2, "0")}/${String(d.getMonth() + 1).padStart(2, "0")}/${d.getFullYear()}`;
const hoje = new Date(new Date().toLocaleString("en-US", { timeZone: "America/Sao_Paulo" }));
// mês do relatório (mm/aaaa): PV_INICIO aceita "11/2026" ou "01/11/2026"; vazio = mês passado
const mesDe = (s) => { const m = String(s || "").trim().match(/(\d{1,2})\/(\d{4})$/); return m ? `${m[1].padStart(2, "0")}/${m[2]}` : ""; };
const inicio = mesDe(process.env.PV_INICIO) || dd(new Date(hoje.getFullYear(), hoje.getMonth() - 1, 1)).slice(3);
const fim = inicio;
console.log(`Produção por vendedor do mês ${inicio} em ${pracas.length} praças`);

if (process.env.SONDAR) {
  const p = pracas.find((x) => x.codigo === (EXTRA.praca || process.env.PV_PRACA || "156")) || pracas[0];
  const sess = await login(p.codigo, p.senha);
  // datas=01/11/2026,26/11/2026,...: só conta os registros de cada relatório em cada data
  if (EXTRA.datas) {
    for (const dt of EXTRA.datas.split(",").map((x) => x.trim()).filter(Boolean))
      for (const rel of RELS) {
        try {
          const { html } = await umRelatorio(sess, p.codigo, rel, dt, dt);
          const ls = linhasTabela(html);
          const tot = ls.find((c) => /Total Registros/i.test(c[0] || "")) || [];
          console.log(`SONDA ${p.codigo} ${dt} ${rel.tipo}: ${tot.join(" ")} | ex: ${(ls[2] || []).join(" ¦ ")}`);
        } catch (e) { console.log(`SONDA ${dt} ${rel.tipo}: erro ${e?.message || e}`); }
      }
    process.exit(0);
  }
  for (const rel of RELS) {
    try {
      const { f, params, html } = await umRelatorio(sess, p.codigo, rel, inicio, fim);
      console.log(`SONDA ${rel.form} -> action=${f.acao}`);
      for (const c of f.campos) console.log(`   campo ${c.nome} [${c.tipo}] valor=${c.valor} opcoes=${c.opcoes.join(" | ")}`);
      console.log(`   enviado: ${mascara(new URLSearchParams(params).toString())}`);
      console.log(`   cabeçalho: ${texto(html).slice(0, 300)}`);
      const ls = linhasTabela(html);
      console.log(`   ${ls.length} linhas de tabela; primeiras:`);
      for (const c of ls.slice(0, 30)) console.log("   | " + c.join(" ¦ "));
      console.log("   últimas:");
      for (const c of ls.slice(-6)) console.log("   | " + c.join(" ¦ "));
    } catch (e) { console.log(`SONDA ${rel.form}: erro ${e?.message || e}`); }
  }
  process.exit(0);
}

const resultado = { coletadoEm: new Date().toISOString(), inicio, fim, pracas: [], linhas: [] };
const fila = [...pracas];
await Promise.all(Array.from({ length: 4 }, async () => {
  while (fila.length) {
    const p = fila.shift();
    const nome = NOMES[p.codigo] || p.codigo;
    let erro = "";
    for (let t = 1; t <= 3; t++) {
      try {
        const sess = await login(p.codigo, p.senha);
        const out = [];
        for (const rel of RELS) {
          const { html } = await umRelatorio(sess, p.codigo, rel, inicio, fim);
          const cod = (texto(html).match(/C.DIGO:\s*([0-9A-Z]+)/i) || [])[1];
          if (cod && semZero(cod) !== semZero(p.codigo)) throw new Error(`${rel.form}: veio a praça ${cod}`);
          for (const c of linhasTabela(html)) out.push([p.codigo, nome, rel.tipo, ...c]);
        }
        resultado.linhas.push(...out);
        resultado.pracas.push({ codigo: p.codigo, nome, ok: true, linhas: out.length });
        console.log(`✔ ${p.codigo} ${nome}: ${out.length} linhas`);
        erro = "";
        break;
      } catch (e) {
        erro = String(e?.message || e);
        console.log(`… ${p.codigo} tentativa ${t}: ${erro}`);
        if (t < 3) await new Promise((r) => setTimeout(r, 20_000 * t));
      }
    }
    if (erro) { resultado.pracas.push({ codigo: p.codigo, nome, ok: false, erro }); console.log(`✘ ${p.codigo} ${nome}: ${erro}`); }
  }
}));

const url = (process.env.PAINEL_URL || "https://amels.app") + "/api/hapvida/prodvendedor";
const res = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${process.env.PAINEL_TOKEN || ""}` }, body: JSON.stringify(resultado) });
console.log(`Painel: ${res.status} ${(await res.text()).slice(0, 300)}`);
if (!res.ok) process.exit(1);
