import Link from "next/link";
import { exigirTela } from "@/lib/auth";
import { getDados } from "@/lib/data";
import { daEquipe, filtrarPeriodo, multi, um, montarLink } from "@/lib/consulta";
import { rotuloPraca, ordemPraca } from "@/lib/pracas";
import { montarConfirmacoes, montarConfirmacoesSp, STATUS_CONF, ORIGEM_CONF, mesReferencia, somaMes, hoje, horaBR, type StatusConf, type Confirmacao, type OrigemConf } from "@/lib/cobranca";
import { brl, brlCurto, int, dataBR, mesBR, titulo } from "@/lib/formato";
import Topo from "@/components/Topo";
import FiltrosForm from "@/components/FiltrosForm";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const POR_PAGINA = 50;

/** praça da venda (as filiais de SP viram SP Capital) e o nome sem o código, como aparece na tabela */
const pracaDe = (c: { filial: string }) => (c.filial ? (/NDI SP/i.test(c.filial) ? "0241" : c.filial) : "");
const nomePraca = (p: string) => (p ? rotuloPraca(p).replace(/\s*\([^)]*\)$/, "") : "—");
const ORDEM: StatusConf[] = ["pago", "programado", "a_programar", "aguardando", "nao_entrou"];

function Selo({ s }: { s: StatusConf }) {
  const st = STATUS_CONF[s];
  return (
    <span className={`selo c-${st.cor}`} title={st.ajuda}>
      <i className={`dot d-${st.cor}`} />
      {st.label}
    </span>
  );
}

function Parcelas({ c }: { c: Confirmacao }) {
  const t = { paga: "paga", pendente: "pendente", nao_prevista: "ainda não prevista" };
  return (
    <span className="parc" title={c.parcelas.map((p, i) => i + 1 + "ª " + t[p]).join(" · ")}>
      {c.parcelas.map((p, i) => (
        <i key={i} className={p}>{i + 1}</i>
      ))}
    </span>
  );
}

let memo: { ref: unknown; ref2: unknown; dia: string; lista: Confirmacao[] } | null = null;

export default async function Confirmacoes({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sessao = await exigirTela("confirmacao");
  const spTodos = await searchParams;
  const sp = um(spTodos); // filtros de uma opção; os de várias usam multi(spTodos.x)
  const dados = await getDados();
  const master = sessao.perfil === "master" || sessao.perfil === "cobranca"; // vê todas as equipes
  // o cálculo só é refeito quando os dados mudam
  // refeito quando os dados mudam, ao virar o dia e às 14h (quando os pagamentos do dia passam a contar como pagos)
  const momento = hoje() + (horaBR() >= 14 ? "T" : "M");
  if (!memo || memo.ref !== dados.contratos150 || memo.ref2 !== dados.pimInfo || memo.dia !== momento)
    memo = { ref: dados.contratos150, ref2: dados.pimInfo, dia: momento, lista: [...montarConfirmacoes(dados.contratos150), ...montarConfirmacoesSp(dados.pimInfo, dados.periciaInfo, dados.mpeInfo || [])] };
  const todas = daEquipe(memo.lista, sessao);

  const mesAtual = hoje().slice(0, 7);
  const f = {
    periodo: multi(spTodos.periodo).length ? multi(spTodos.periodo) : [mesAtual],
    supervisor: multi(spTodos.supervisor),
    vendedor: multi(spTodos.vendedor),
    status: multi(spTodos.status).filter((x): x is StatusConf => x in STATUS_CONF),
    origem: multi(spTodos.origem).filter((x): x is OrigemConf => x in ORIGEM_CONF),
    praca: multi(spTodos.praca),
    q: (sp.q || "").trim(),
    pagina: Math.max(1, Number(sp.pagina) || 1),
  };
  const link = (muda: Record<string, string | number | string[]>) =>
    montarLink("/confirmacao", { periodo: f.periodo, supervisor: f.supervisor, vendedor: f.vendedor, status: f.status, origem: f.origem, praca: f.praca, q: f.q, ...muda });

  const filtrar = (ls: Confirmacao[], ignorar: string[] = []) => {
    let r = ignorar.includes("periodo") ? ls : filtrarPeriodo(ls, f.periodo);
    if (!ignorar.includes("origem") && f.origem.length) r = r.filter((c) => f.origem.includes(c.origem));
    if (!ignorar.includes("praca") && f.praca.length) r = r.filter((c) => f.praca.includes(pracaDe(c)));
    if (!ignorar.includes("supervisor") && f.supervisor.length) r = r.filter((c) => f.supervisor.includes(c.supervisor));
    if (!ignorar.includes("vendedor") && f.vendedor.length) r = r.filter((c) => f.vendedor.includes(c.vendedor));
    if (!ignorar.includes("q") && f.q) {
      const q = f.q.toUpperCase();
      r = r.filter((c) => c.cliente.toUpperCase().includes(q) || c.contrato.toUpperCase().includes(q) || c.vendedor.toUpperCase().includes(q));
    }
    return r;
  };

  const meses = [...new Set(todas.map((c) => c.mes).filter(Boolean))].sort().reverse();
  if (!meses.includes(mesAtual)) meses.unshift(mesAtual);
  const periodos = [
    ...meses.slice(0, 18).map((m) => ({ valor: m, rotulo: m === mesAtual ? `Este mês (${mesBR(m)})` : mesBR(m) })),
    { valor: "3m", rotulo: "Últimos 3 meses" },
    { valor: "6m", rotulo: "Últimos 6 meses" },
    { valor: "12m", rotulo: "Últimos 12 meses" },
    { valor: "todos", rotulo: "Todo o histórico" },
  ];
  const supervisoresLista = [...new Set(todas.map((c) => c.supervisor).filter(Boolean))].sort();
  const mostrarSup = master || supervisoresLista.length > 1;
  const todosVend = [...new Set(filtrar(todas, ["vendedor", "q"]).map((c) => c.vendedor).filter(Boolean))].sort();
  const vendedores = todosVend; // a busca do filtro dá conta de listas grandes

  const semStatus = filtrar(todas);
  const por = Object.fromEntries(ORDEM.map((k) => [k, { qtd: 0, valor: 0 }])) as Record<StatusConf, { qtd: number; valor: number }>;
  for (const c of semStatus) {
    por[c.status].qtd++;
    por[c.status].valor += c.valor;
  }
  const total = semStatus.reduce((a, c) => a + c.valor, 0);
  const pctPago = total ? (por.pago.valor / total) * 100 : 0;
  const hj = hoje();
  const proximo = semStatus.filter((c) => c.status === "programado" && c.dataPgto >= hj).reduce((m, c) => (!m || c.dataPgto < m ? c.dataPgto : m), "");

  // ordem: programados primeiro (pela data), depois os demais pela data mais recente
  const lista = (f.status.length ? semStatus.filter((c) => f.status.includes(c.status)) : semStatus).sort(
    (a, b) => (b.dataPgto || b.mesCliente).localeCompare(a.dataPgto || a.mesCliente) || a.cliente.localeCompare(b.cliente),
  );
  const totalPaginas = Math.max(1, Math.ceil(lista.length / POR_PAGINA));
  const pagina = Math.min(f.pagina, totalPaginas);
  const itens = lista.slice((pagina - 1) * POR_PAGINA, pagina * POR_PAGINA);

  // ranking
  const agruparPorSup = mostrarSup && !f.supervisor.length && !f.vendedor.length;
  const rk = new Map<string, { nome: string; sup: string; qtd: number; valor: number; pago: number; prog: number; nao: number }>();
  for (const c of semStatus) {
    const k = agruparPorSup ? c.supervisor : c.vendedor;
    const x = rk.get(k) || rk.set(k, { nome: k, sup: c.supervisor, qtd: 0, valor: 0, pago: 0, prog: 0, nao: 0 }).get(k)!;
    x.qtd++;
    x.valor += c.valor;
    if (c.status === "pago") x.pago += c.valor;
    if (c.status === "programado" || c.status === "a_programar") x.prog += c.valor;
    if (c.status === "nao_entrou") x.nao++;
  }
  const rank = f.vendedor.length === 1 ? [] : [...rk.values()].sort((a, b) => b.valor - a.valor);

  return (
    <>
      <Topo sessao={sessao} ativo="confirmacao" />
      <main>
        {dados.erros.map((e) => <div key={e} className="aviso erro">{e}</div>)}
        <div className="fontes">
          <Link href="/confirmacao/indice">Índice 2ª, 3ª e 4ª</Link>
          <Link href="/confirmacao" className="ativo">Pagamentos ao vendedor</Link>
        </div>
        <div className="secao-titulo" style={{ marginTop: 0 }}>
          <h2>Pagamentos de confirmação</h2>
          <span className="muted small">
            Comissão da 2ª, 3ª e 4ª parcela (Individual, PIM SP e Individual SP), paga depois que a parcela do cliente entra.
          </span>
        </div>

        <div className="card card-pad">
          <FiltrosForm
            rota="/confirmacao"
            manter={[]}
            periodos={periodos}
            periodoPadrao={`Este mês (${mesBR(mesAtual)})`}
            supervisores={mostrarSup ? supervisoresLista.map((s) => ({ valor: s, rotulo: titulo(s) })) : null}
            vendedores={vendedores.map((v) => ({ valor: v, rotulo: titulo(v) }))}
            status={ORDEM.map((k) => ({ valor: k, rotulo: STATUS_CONF[k].label }))}
            valores={{ periodo: f.periodo, supervisor: f.supervisor, vendedor: f.vendedor, status: f.status, q: f.q, origem: f.origem, praca: f.praca }}
            origens={(Object.keys(ORIGEM_CONF) as OrigemConf[]).filter((o) => todas.some((c) => c.origem === o)).map((o) => ({ valor: o, rotulo: ORIGEM_CONF[o] }))}
            pracas={[...new Set(todas.map(pracaDe).filter(Boolean))].sort(ordemPraca).map((p) => ({ valor: p, rotulo: nomePraca(p) }))}
          />
          <p className="muted small" style={{ margin: "8px 2px 0" }}>
            O período é o mês do pagamento ao vendedor. Quando ainda não tem data, vale o mês em que a parcela do cliente entrou ou deveria entrar.
          </p>
        </div>

        <div className="kpis">
          <div className="card kpi">
            <div className="rot">Parcelas de confirmação</div>
            <div className="val num">{int(semStatus.length)}</div>
            <div className="sub">{int(new Set(semStatus.map((c) => c.vendedor)).size)} vendedores · {brl(total)}</div>
          </div>
          <div className="card kpi">
            <div className="rot">Pago</div>
            <div className="val num" style={{ color: "var(--verde)" }}>{brlCurto(por.pago.valor)}</div>
            <div className="barra"><i style={{ width: `${pctPago}%`, background: "var(--verde)" }} /></div>
            <div className="sub">{int(por.pago.qtd)} parcelas · {pctPago.toLocaleString("pt-BR", { maximumFractionDigits: 0 })}% do total</div>
          </div>
          <div className="card kpi">
            <div className="rot">Programado · a programar</div>
            <div className="val num" style={{ color: "var(--azul)" }}>{brlCurto(por.programado.valor + por.a_programar.valor)}</div>
            <div className="sub">
              {int(por.programado.qtd + por.a_programar.qtd)} parcelas{proximo ? ` · próximo ${dataBR(proximo).slice(0, 5)}` : ""}
            </div>
          </div>
          <div className="card kpi">
            <div className="rot">Parcela do cliente não entrou</div>
            <div className="val num" style={{ color: por.nao_entrou.qtd ? "var(--vermelho)" : undefined }}>{brlCurto(por.nao_entrou.valor)}</div>
            <div className="sub">{int(por.nao_entrou.qtd)} parcelas · {int(por.aguardando.qtd)} ainda no prazo</div>
          </div>
        </div>

        <div className="status-grid">
          {ORDEM.map((k) => {
            const st = STATUS_CONF[k];
            const ativo = f.status.length === 1 && f.status[0] === k;
            return (
              <Link key={k} href={link({ status: ativo ? [] : [k] })} className={`st-card ${ativo ? "ativo" : ""}`} title={st.ajuda}>
                <div className="t"><i className={`dot d-${st.cor}`} />{st.label}</div>
                <div className="n num">{int(por[k].qtd)}</div>
                <div className="v num">{brl(por[k].valor)}</div>
              </Link>
            );
          })}
        </div>

        {rank.length > 0 && (
          <>
            <div className="secao-titulo">
              <h2>{agruparPorSup ? "Por supervisor" : "Por vendedor"}</h2>
              <span className="muted small">{agruparPorSup ? "clique para ver a equipe" : "clique para ver as parcelas do vendedor"}</span>
            </div>
            <div className="card tabela-wrap">
              <table className="cartoes">
                <thead>
                  <tr>
                    <th>{agruparPorSup ? "Supervisor" : "Vendedor"}</th>
                    <th className="r">Parcelas</th>
                    <th className="r">Comissão</th>
                    <th className="r">Pago</th>
                    <th className="r">Programado</th>
                    <th className="r">Não entrou</th>
                  </tr>
                </thead>
                <tbody>
                  {rank.slice(0, 100).map((r) => (
                    <tr key={r.nome}>
                      <td className="lead">
                        <Link className="nome" href={agruparPorSup ? link({ supervisor: [r.nome], vendedor: [] }) : link({ vendedor: [r.nome] })}>
                          {titulo(r.nome || "(sem nome)")}
                        </Link>
                        {!agruparPorSup && mostrarSup && f.supervisor.length !== 1 && <div className="muted small">{titulo(r.sup)}</div>}
                      </td>
                      <td className="r num" data-r="Parcelas">{int(r.qtd)}</td>
                      <td className="r num" data-r="Comissão">{brl(r.valor)}</td>
                      <td className="r num" data-r="Pago">{brl(r.pago)}</td>
                      <td className="r num" data-r="Programado">{brl(r.prog)}</td>
                      <td className="r num" data-r="Não entrou" style={{ color: r.nao ? "var(--vermelho)" : undefined }}>{int(r.nao)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}

        <div className="secao-titulo">
          <h2>Lançamentos{f.vendedor.length === 1 ? ` · ${titulo(f.vendedor[0])}` : ""}</h2>
          <span className="muted small">{int(lista.length)} encontrados</span>
        </div>
        <div className="card">
          {itens.length === 0 ? (
            <div className="vazio">Nenhuma parcela de confirmação com esses filtros.</div>
          ) : (
            <div className="tabela-wrap">
              <table className="cartoes">
                <thead>
                  <tr>
                    <th>Data</th>
                    <th>Cliente / contrato</th>
                    <th>Vendedor</th>
                    <th>Origem</th>
                    <th>Praça</th>
                    <th className="r">Comissão</th>
                    <th>Status</th>
                    <th>Parcelas</th>
                    <th>Pagamento</th>
                  </tr>
                </thead>
                <tbody>
                  {itens.map((c) => (
                    <tr key={c.id}>
                      <td className="num" data-r="Data">{dataBR(c.dataVenda)}</td>
                      <td className="lead">
                        <div className="nome">{titulo(c.cliente || "—")}</div>
                        <div className="muted small">{c.contrato}</div>
                      </td>
                      <td data-r="Vendedor">
                        {titulo(c.vendedor)}
                        {mostrarSup && <div className="muted small so-pc">{titulo(c.supervisor)}</div>}
                      </td>
                      <td data-r="Origem"><div className="orig-conf"><span className="tag">{ORIGEM_CONF[c.origem]}</span><span className="parc-linha">{c.parcela}ª parcela</span></div></td>
                      <td data-r="Praça">{nomePraca(pracaDe(c))}</td>
                      <td className="r num" data-r="Comissão">
                        {brl(c.valor)}
                        {c.pct && <div className="muted small">{c.pct}</div>}
                      </td>
                      <td data-r="Status"><Selo s={c.status} /></td>
                      <td data-r="Parcelas"><Parcelas c={c} /></td>
                      <td className="num" data-r="Pagamento">
                        {c.status === "pago" && c.dataPgto ? (
                          dataBR(c.dataPgto)
                        ) : c.dataPgto ? (
                          <span className="previsto" title="Pagamento programado">previsto {dataBR(c.dataPgto)}</span>
                        ) : (
                          <span className="muted small" title="Mês em que a parcela do cliente deveria entrar">
                            {c.status === "nao_entrou" ? "não entrou" : "aguarda cliente"} · {mesBR(c.mesCliente)}
                          </span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {totalPaginas > 1 && (
            <div className="paginacao">
              <span className="muted">Página {pagina} de {totalPaginas}</span>
              <div className="bts">
                {pagina > 1 ? <Link href={link({ pagina: pagina - 1 })}>‹ Anterior</Link> : <span className="desab">‹ Anterior</span>}
                {pagina < totalPaginas ? <Link href={link({ pagina: pagina + 1 })}>Próxima ›</Link> : <span className="desab">Próxima ›</span>}
              </div>
            </div>
          )}
        </div>

        <div className="card card-pad" style={{ marginTop: 16 }}>
          <h3 style={{ margin: "0 0 6px" }}>Como funciona</h3>
          <ul className="small muted" style={{ margin: 0, paddingLeft: 18, lineHeight: 1.6 }}>
            <li><b>Pago</b>: a comissão já foi paga ao vendedor.</li>
            <li><b>Programado</b>: o cliente pagou a parcela e o pagamento da comissão já tem data.</li>
            <li><b>A programar</b>: o cliente pagou a parcela, mas o pagamento da comissão ainda não tem data.</li>
            <li><b>Aguardando cliente</b>: a parcela do cliente ainda não foi paga, mas está no prazo.</li>
            <li><b>Não entrou</b>: a parcela do cliente deveria ter sido paga até {mesBR(somaMes(mesReferencia(), -1))} e não foi (veja a tela de Inadimplência).</li>
            <li>
              <b>Data</b>: dia da venda. <b>Origem</b>: de qual parcela do cliente é a comissão. <b>Comissão</b>: valor que o vendedor recebe por essa parcela e o % dele.
              <b> Parcelas</b>: quais parcelas o cliente já pagou. <b>Pagamento</b>: dia em que a comissão foi paga, ou a data prevista; se o cliente ainda não pagou, o mês em que a parcela deveria entrar.
            </li>
            <li>
              No resumo por {mostrarSup ? "supervisor e vendedor" : "vendedor"}: <b>Parcelas</b> é a quantidade de parcelas, <b>Comissão</b> o total, <b>Pago</b> e <b>Programado</b> quanto já foi pago ou tem data,
              e <b>Não entrou</b> quantas parcelas o cliente não pagou.
            </li>
          </ul>
        </div>

        <div className="rodape-info">
          <span>
            Atualizado às {dados.atualizadoEm.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit", timeZone: "America/Sao_Paulo" })} de{" "}
            {dados.atualizadoEm.toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" })}
          </span>
        </div>
      </main>
    </>
  );
}
