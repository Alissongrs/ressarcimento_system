import React, { useCallback, useEffect, useMemo, useState } from 'react';
import apiClient from '../services/apiClient';
import {
  ResponsiveContainer, ComposedChart, Bar, XAxis, YAxis, Tooltip, ReferenceLine, Cell, CartesianGrid,
} from 'recharts';
import ModalFaturaMontada from './ModalFaturaMontada';
import { RegrasModal } from './UsinasPanel';
import Paginacao from './Paginacao';
import { paginar } from '../lib/paginacao';
import { medirTela } from '../lib/tempoTela';

// 🅰️ Aba ACER (empresa 2028) — dentro de /analise-desvio.
// Fonte: FATURA_ACER_DADOS_EXTRAIDOS (normalizador JSON). Mesmo motor F01–F05 do resto,
// apontado para a tabela da Acer (endpoints /api/v1/acer/*). Métricas e tabela 100% Acer.

const brl = (v) => Number(v || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const num = (v) => Number(v || 0).toLocaleString('pt-BR', { maximumFractionDigits: 0 });
const pct = (v) => `${Number(v || 0).toLocaleString('pt-BR', { maximumFractionDigits: 0 })}%`;
// O link da Acer termina em '.pdf.json' (JSON de extração); o PDF real é a URL sem o '.json'.
const pdfLink = (l) => String(l || '').replace(/\.json$/i, '');
const fmtBR = (n) => (Number.isFinite(Number(n)) ? Number(n) : 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const parseBR = (s) => {
  if (typeof s === 'number') return s;
  const t = String(s ?? '').trim();
  if (!t) return 0;
  return t.includes(',') ? (Number(t.replace(/\./g, '').replace(',', '.')) || 0) : (Number(t) || 0);
};
const ACER_COD_EMPRESA = 2028;
const SEM_ACHADOS = [];

// Loop de precisão (item 1): causas-raiz de um falso apontamento. Mesmos códigos aceitos pelo
// backend (PUT /api/v1/acer/veredito). "legítimo/em tratativa" = a conta está certa (ex.: valor já em negociação).
const MOTIVOS_VEREDITO = [
  { v: 'extracao', label: 'Erro de extração' },
  { v: 'regra', label: 'Falso positivo da regra' },
  { v: 'dado_faltando', label: 'Faltou dado' },
  { v: 'legitimo_em_tratativa', label: 'Legítimo / em tratativa' },
];

// Controle de conferência de UM apontamento (fatura + regra): ✓ confirmado / ✗ falso + causa raiz.
// Grava em FATURA_ACER_DADOS_EXTRAIDOS.apontamento_veredito_json via PUT /api/v1/acer/veredito.
// `inicial` = { veredito, motivo, por, em } já salvo (ou null). Clicar no veredito ativo desfaz.
function VereditoAcer({ faturaId, codigo, inicial, onSalvo }) {
  const [vered, setVered] = useState(inicial?.veredito || '');
  const [motivo, setMotivo] = useState(inicial?.motivo || '');
  const [por, setPor] = useState(inicial?.por || '');
  const [em, setEm] = useState(inicial?.em || '');
  const [salvando, setSalvando] = useState(false);
  const [erro, setErro] = useState('');
  const codOK = /^F[0-9]{2}$/.test(String(codigo || ''));

  const gravar = useCallback(async (novoVered, novoMotivo) => {
    if (!codOK) { setErro('código inválido'); return; }
    setSalvando(true); setErro('');
    const mot = novoVered === 'falso' ? (novoMotivo ?? motivo ?? '') : '';
    try {
      const { data } = await apiClient.put('/api/v1/acer/veredito', {
        id: String(faturaId), codigo, veredito: novoVered, motivo: mot,
      });
      setVered(novoVered); setMotivo(mot);
      setPor(data?.por || ''); setEm(data?.em || '');
      onSalvo?.(String(faturaId), codigo, novoVered ? { veredito: novoVered, motivo: mot, por: data?.por, em: data?.em } : null);
    } catch (e) {
      setErro(e?.response?.data?.error || 'falha ao gravar');
    } finally { setSalvando(false); }
  }, [faturaId, codigo, codOK, motivo, onSalvo]);

  if (!codOK) return <span className="text-[10px] opacity-40">—</span>;
  const titulo = por ? `conferido por ${por}${em ? ` em ${em}` : ''}` : 'marcar conferência';
  return (
    <span className="inline-flex items-center gap-1 align-middle" onClick={(e) => e.stopPropagation()} title={titulo}>
      <button type="button" disabled={salvando}
        onClick={() => gravar(vered === 'confirmado' ? '' : 'confirmado')}
        className={`cpv2-btn ${vered === 'confirmado' ? 'cpv2-btn--primary' : 'cpv2-btn--ghost'}`}
        style={vered === 'confirmado' ? { background: '#1f9d6b', borderColor: '#1f9d6b', color: '#fff' } : undefined}
        title="Apontamento confirmado na conferência">✓</button>
      <button type="button" disabled={salvando}
        onClick={() => gravar(vered === 'falso' ? '' : 'falso', motivo)}
        className="cpv2-btn cpv2-btn--ghost"
        style={vered === 'falso' ? { background: 'var(--danger)', borderColor: 'var(--danger)', color: '#fff' } : undefined}
        title="Falso apontamento">✗</button>
      {vered === 'falso' && (
        <select className="cpv2-select" value={motivo} disabled={salvando}
          onChange={(e) => gravar('falso', e.target.value)} title="Causa raiz do falso apontamento">
          <option value="">motivo…</option>
          {MOTIVOS_VEREDITO.map((m) => <option key={m.v} value={m.v}>{m.label}</option>)}
        </select>
      )}
      {salvando && <span className="text-[10px] opacity-50">…</span>}
      {erro && <span className="text-[10px] text-[var(--danger)]">{erro}</span>}
    </span>
  );
}

const ROTULO_MOTIVO = { extracao: 'extração', regra: 'regra', dado_faltando: 'faltou dado', legitimo_em_tratativa: 'legítimo/tratativa' };

// Painel de precisão (item 6): lê /api/v1/acer/veredito-painel e mostra, por regra, quantos
// apontamentos sobrevivem à conferência (% confirmados) + as causas-raiz dos falsos. Recarrega
// quando um veredito é gravado (prop `versao`).
function PainelPrecisaoAcer({ versao }) {
  const [dados, setDados] = useState(null);
  const [erro, setErro] = useState('');
  const [carregando, setCarregando] = useState(true);
  const carregar = useCallback(() => {
    setCarregando(true); setErro('');
    apiClient.get('/api/v1/acer/veredito-painel')
      .then(({ data }) => setDados(data))
      .catch((e) => setErro(e?.response?.data?.error || e.message))
      .finally(() => setCarregando(false));
  }, []);
  useEffect(() => { carregar(); }, [carregar, versao]);

  const regras = dados?.por_regra || SEM_ACHADOS;
  const corPrec = (p) => (p >= 80 ? '#1f9d6b' : p >= 50 ? '#d97706' : 'var(--danger)');
  const motivosTxt = (m) => Object.entries(m || {}).sort((a, b) => b[1] - a[1])
    .map(([k, v]) => `${ROTULO_MOTIVO[k] || k} ${v}`).join(' · ') || '—';

  return (
    <div className="rounded-lg border border-[var(--cpv2-border)] bg-[var(--cpv2-surface)] p-3">
      <div className="flex flex-wrap items-center gap-3 mb-2">
        <div className="font-semibold text-sm">🎯 Painel de precisão (conferência por regra)</div>
        {dados && (
          <span className="text-xs opacity-70">
            {num(dados.total_conferidos)} apontamentos conferidos · {num(dados.total_confirmados)} confirmados · {num(dados.total_falsos)} falsos
            {' · '}precisão geral <b style={{ color: corPrec(dados.precisao_pct) }}>{pct(dados.precisao_pct)}</b>
          </span>
        )}
        <button onClick={carregar} className="cpv2-btn cpv2-btn--ghost ml-auto" title="Recarregar">↻</button>
      </div>
      {erro && <div className="text-xs text-[var(--danger)]">{erro}</div>}
      {carregando && !dados && <div className="text-xs opacity-60">carregando…</div>}
      {dados && regras.length === 0 && (
        <div className="text-xs opacity-60">Nenhum apontamento conferido ainda. Use os botões ✓/✗ na lista e no detalhe das regras.</div>
      )}
      {regras.length > 0 && (
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr className="text-left opacity-70">
                <th className="p-1">Regra</th><th className="p-1 text-right">Conferidos</th>
                <th className="p-1 text-right">Confirmados</th><th className="p-1 text-right">Falsos</th>
                <th className="p-1">Precisão</th><th className="p-1">Causas raiz (falsos)</th>
              </tr>
            </thead>
            <tbody>
              {regras.map((r) => (
                <tr key={r.codigo} className="border-t border-[var(--cpv2-border)]">
                  <td className="p-1 font-mono font-semibold">{r.codigo}</td>
                  <td className="p-1 text-right tabular-nums">{num(r.conferidos)}</td>
                  <td className="p-1 text-right tabular-nums" style={{ color: '#1f9d6b' }}>{num(r.confirmados)}</td>
                  <td className="p-1 text-right tabular-nums" style={{ color: 'var(--danger)' }}>{num(r.falsos)}</td>
                  <td className="p-1">
                    <div className="flex items-center gap-2">
                      <div className="h-2 rounded bg-[var(--cpv2-border)] flex-1 min-w-[60px] overflow-hidden">
                        <div className="h-full rounded" style={{ width: `${Math.max(0, Math.min(100, r.precisao_pct))}%`, background: corPrec(r.precisao_pct) }} />
                      </div>
                      <span className="tabular-nums font-semibold" style={{ color: corPrec(r.precisao_pct) }}>{pct(r.precisao_pct)}</span>
                    </div>
                  </td>
                  <td className="p-1 opacity-80">{r.falsos > 0 ? motivosTxt(r.motivos) : '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

// Regras do botão ⚙ Regras (ANEEL F28/F41/F42/F58 e CIP F51) — o que acharam na base da Acer.
// F01–F05 seguem na tabela principal; aqui ficam só as regras escolhidas no botão.
function OutrasRegrasAcer({ versao, onRegras, onVeredito }) {
  const [dados, setDados] = useState(null);
  const [erro, setErro] = useState('');
  const [alertas, setAlertas] = useState(false);
  const [aberta, setAberta] = useState(null);
  // o servidor calcula em segundo plano (minutos): enquanto responde {calculando:true}, pergunta de novo a cada 15 s
  const timer = React.useRef(null);
  const carregar = useCallback((refresh) => {
    setErro('');
    clearTimeout(timer.current);
    apiClient.get('/api/v1/acer/regras-achados', { params: refresh ? { refresh: 1 } : {} })
      .then(({ data }) => {
        if (data?.calculando) timer.current = setTimeout(() => carregar(false), 15000);
        else setDados(data);
      })
      .catch((e) => setErro(e?.response?.data?.error || e.message));
  }, []);
  useEffect(() => { setDados(null); carregar(versao > 0); return () => clearTimeout(timer.current); }, [carregar, versao]);
  // Loop de precisão: reflete o veredito salvo no item (sem recalcular as 68 mil faturas).
  const aplicarVeredito = useCallback((faturaId, codigo, obj) => {
    setDados((d) => (!d ? d : {
      ...d,
      itens: (d.itens || []).map((it) => {
        if (String(it.id) !== String(faturaId)) return it;
        const vj = { ...(it.veredito_json || {}) };
        if (obj) vj[codigo] = obj; else delete vj[codigo];
        return { ...it, veredito_json: vj };
      }),
    }));
    onVeredito?.();
  }, [onVeredito]);
  const itens = useMemo(() => (dados?.itens || SEM_ACHADOS).filter((i) => alertas || i.erros > 0), [dados, alertas]);
  const extras = (dados?.selecionadas || SEM_ACHADOS).filter((c) => !/^F0[1-5]$/.test(c));
  const resumo = (m) => Object.entries(m || {}).map(([k, v]) => `${k} ${v}`).join(' · ') || '—';
  return (
    <div className="rounded-lg border border-[var(--cpv2-border)] bg-[var(--cpv2-surface)] p-3">
      <div className="flex flex-wrap items-center gap-3 mb-2">
        <div className="font-semibold text-sm">Outras regras (tarifa/bandeira da ANEEL e CIP)</div>
        <button onClick={onRegras} className="cpv2-btn cpv2-btn--ghost" title="Escolher as regras do catálogo que rodam na Acer">⚙ Regras</button>
        {dados && (
          <span className="text-xs opacity-70">
            {extras.length ? `regras: ${extras.join(', ')}` : 'nenhuma regra extra marcada — clique em ⚙ Regras'}
            {' · '}erros: {resumo(dados.por_regra)} · alertas: {resumo(dados.por_alerta)} · {brl(dados.valor_estimado)} nos erros
            {!dados.aneel_importado && ' · tarifas da ANEEL ainda não importadas'}
            {' · '}calculado {dados.gerado_em}
          </span>
        )}
        <label className="text-xs flex items-center gap-1 ml-auto">
          <input type="checkbox" checked={alertas} onChange={(e) => setAlertas(e.target.checked)} /> mostrar alertas
        </label>
        <button onClick={() => { setDados(null); carregar(true); }} className="cpv2-btn cpv2-btn--ghost" title="Recalcular agora">↻</button>
      </div>
      {erro && <div className="text-xs text-[var(--danger)]">{erro}</div>}
      {!dados && !erro && <div className="text-xs opacity-60">calculando… (lê as 68 mil faturas, pode levar alguns minutos)</div>}
      {dados && (itens.length === 0 ? <div className="text-xs opacity-60">nada apontado{!alertas && ' com erro (marque "mostrar alertas")'}.</div> : (
        <div className="max-h-[420px] overflow-auto">
          <table className="w-full text-xs">
            <thead className="sticky top-0 bg-[var(--cpv2-surface)]">
              <tr className="text-left opacity-70">
                <th className="p-1">UC</th><th className="p-1">Distribuidora</th><th className="p-1">Município</th>
                <th className="p-1">Mês</th><th className="p-1">Regras</th><th className="p-1 text-right">Valor (erros)</th><th className="p-1">Fatura</th>
              </tr>
            </thead>
            <tbody>
              {itens.slice(0, 1000).map((i) => (
                <React.Fragment key={i.id}>
                  <tr className="border-t border-[var(--cpv2-border)] cursor-pointer hover:bg-[var(--cpv2-hover,rgba(0,0,0,.03))]"
                    onClick={() => setAberta(aberta === i.id ? null : i.id)}>
                    <td className="p-1">{i.uc}</td><td className="p-1">{i.distribuidora}</td><td className="p-1">{i.cidade}</td>
                    <td className="p-1">{i.mes_referencia}</td>
                    <td className="p-1">{[...new Set(i.achados.map((a) => `${a.codigo}${a.nivel === 'ALERTA' ? ' (alerta)' : ''}`))].join(', ')}</td>
                    <td className="p-1 text-right">{i.valor_estimado ? brl(i.valor_estimado) : '—'}</td>
                    <td className="p-1">{i.link_fatura ? <a href={pdfLink(i.link_fatura)} target="_blank" rel="noreferrer" className="text-[var(--accent)]"
                      onClick={(e) => e.stopPropagation()}>PDF</a> : '—'}</td>
                  </tr>
                  {aberta === i.id && (
                    <tr><td colSpan={7} className="p-2 bg-[color-mix(in_srgb,var(--fg)_4%,transparent)]">
                      {i.achados.map((a, k) => (
                        <div key={k} className="mb-1 flex items-center gap-2 flex-wrap">
                          <span><b style={{ color: a.nivel === 'ERRO' ? 'var(--danger)' : '#d97706' }}>{a.codigo} {a.nivel}</b>
                            {' '}{a.detalhe}{a.valor ? ` — ${brl(a.valor)}` : ''}</span>
                          <VereditoAcer faturaId={i.id} codigo={a.codigo} inicial={i.veredito_json?.[a.codigo]} onSalvo={aplicarVeredito} />
                        </div>
                      ))}
                    </td></tr>
                  )}
                </React.Fragment>
              ))}
            </tbody>
          </table>
          {itens.length > 1000 && <div className="text-xs opacity-60 mt-1">mostrando 1.000 de {num(itens.length)}</div>}
        </div>
      ))}
    </div>
  );
}

const FICHAS = ['', 'F01', 'F02', 'F04', 'F05'];

const COLS = [
  { label: 'UC', key: 'uc', num: false },
  { label: 'Distribuidora', key: 'distribuidora', num: false },
  { label: 'Mês', key: 'mes_ref', num: false },
  { label: 'Grupo', key: 'grupo_tarifario', num: false },
  { label: 'kWh', key: 'kwh_total', num: true },
  { label: 'Energia ativa (R$)', key: 'valor_energia_ativa', num: true },
  { label: 'Desvio', key: 'desvio_pct_max', num: true },
  { label: 'Ficha', key: 'fichas_aplicadas', num: false },
  { label: 'Ressarc. estimado', key: 'ressarcimento_estimado', num: true },
  { label: 'Conferência', key: null, num: false },
  { label: 'Ações', key: null, num: false },
];

export default function AcerPanel() {
  const [resumo, setResumo] = useState(null);
  const [rows, setRows] = useState([]);
  const [ficha, setFicha] = useState('');
  const [dist, setDist] = useState('');
  const [loading, setLoading] = useState(true);
  const [erro, setErro] = useState('');
  const [sort, setSort] = useState({ key: 'ressarcimento_estimado', dir: 'desc' });
  const [reqRow, setReqRow] = useState(null);   // linha gerando requisição
  const [modalFatura, setModalFatura] = useState(null); // fatura no modal completo (igual Auditados)
  const [detalhe, setDetalhe] = useState(null); // UC em análise (modal gráfico + faturas)
  const [feitas, setFeitas] = useState(() => new Set()); // ids que já viraram requisição (some da lista)
  const [okMsg, setOkMsg] = useState('');
  const [regrasAberto, setRegrasAberto] = useState(false);
  const [versaoRegras, setVersaoRegras] = useState(0); // muda ao salvar as regras → recalcula
  const [versaoPainel, setVersaoPainel] = useState(0); // muda ao gravar um veredito → painel recarrega

  useEffect(() => {
    let vivo = true;
    setLoading(true); setErro('');
    const params = { limit: 1000 }; // teto do servidor; a tela mostra 30 por página (09/12/2026)
    if (ficha) params.ficha = ficha;
    if (dist.trim()) params.dist = dist.trim();
    const fim = medirTela('auditoria', 'acer_antiga');
    Promise.all([
      apiClient.get('/api/v1/acer/resumo'),
      apiClient.get('/api/v1/acer/apontamentos', { params }),
    ]).then(([r1, r2]) => {
      fim(true);
      if (!vivo) return;
      setResumo(r1.data);
      setRows(r2.data?.rows || []);
    }).catch((e) => {
      fim(false);
      if (!vivo) return;
      setErro(e?.response?.data?.error || 'Falha ao carregar dados da Acer.');
    }).finally(() => { if (vivo) setLoading(false); });
    return () => { vivo = false; };
  }, [ficha, dist]);

  const sorted = useMemo(() => {
    const arr = rows.filter((r) => !feitas.has(r.id));
    const { key, dir } = sort;
    if (!key) return arr;
    const isNum = COLS.find((c) => c.key === key)?.num;
    arr.sort((a, b) => {
      let va = a[key], vb = b[key];
      if (isNum) { va = Number(va) || 0; vb = Number(vb) || 0; return dir === 'asc' ? va - vb : vb - va; }
      va = String(va ?? ''); vb = String(vb ?? '');
      return dir === 'asc' ? va.localeCompare(vb) : vb.localeCompare(va);
    });
    return arr;
  }, [rows, sort, feitas]);
  // 30 por página, depois do filtro e da ordenação (que valem para todas as linhas). Filtro novo → página 1.
  const [pagina, setPagina] = useState(1);
  useEffect(() => { setPagina(1); }, [ficha, dist, sort]);
  const pag = paginar(sorted, pagina);
  const toggleSort = (key) => { if (!key) return; setSort((s) => (s.key === key ? { key, dir: s.dir === 'asc' ? 'desc' : 'asc' } : { key, dir: 'desc' })); };

  // Loop de precisão: reflete o veredito salvo na linha (persiste entre ordenação/paginação).
  const aplicarVeredito = useCallback((faturaId, codigo, obj) => {
    setRows((rs) => rs.map((r) => {
      if (String(r.id) !== String(faturaId)) return r;
      const vj = { ...(r.veredito_json || {}) };
      if (obj) vj[codigo] = obj; else delete vj[codigo];
      return { ...r, veredito_json: vj };
    }));
    setVersaoPainel((v) => v + 1);
  }, []);

  const pf = resumo?.por_ficha || {};
  const dists = resumo?.por_distribuidora || [];

  return (
    <div className="space-y-4">
      {okMsg && <div className="text-sm text-[var(--success)] font-semibold">{okMsg}</div>}
      {/* Cards — 100% Acer */}
      <div className="flex gap-3 flex-wrap">
        <Kpi label="Unidades (UCs)" valor={num(resumo?.total_ucs)} cor="#7c6f9c" />
        <Kpi label="Faturas" valor={num(resumo?.total_faturas)} cor="#7c6f9c" />
        <Kpi label="Faturas apontadas" valor={num(resumo?.faturas_apontadas)} cor="#b8860b" />
        <Kpi label="UCs apontadas" valor={num(resumo?.ucs_apontadas)} cor="#b8860b" />
        <Kpi label="Ressarcimento estimado" valor={brl(resumo?.ressarcimento_estimado)} cor="#1f9d6b" />
      </div>

      {/* Quebra por ficha + top distribuidoras */}
      <div className="flex gap-4 flex-wrap text-xs">
        <div className="rounded-lg border border-[var(--cpv2-border)] px-4 py-2">
          <div className="text-[10px] uppercase tracking-wide opacity-60 mb-1">Por ficha</div>
          <div className="flex gap-3">
            {['F01', 'F02', 'F04', 'F05'].map((f) => (
              <span key={f}><b>{f}</b> {num(pf[f] || 0)}</span>
            ))}
          </div>
        </div>
        {dists.length > 0 && (
          <div className="rounded-lg border border-[var(--cpv2-border)] px-4 py-2 flex-1 min-w-[280px]">
            <div className="text-[10px] uppercase tracking-wide opacity-60 mb-1">Top distribuidoras (R$)</div>
            <div className="flex gap-3 flex-wrap">
              {dists.slice(0, 6).map((d) => (
                <span key={d.distribuidora} title={`${d.apontamentos} apontamentos`}>{d.distribuidora}: <b>{brl(d.ressarcimento)}</b></span>
              ))}
            </div>
          </div>
        )}
      </div>

      <PainelPrecisaoAcer versao={versaoPainel} />

      <OutrasRegrasAcer versao={versaoRegras} onRegras={() => setRegrasAberto(true)} onVeredito={() => setVersaoPainel((v) => v + 1)} />

      {/* Filtros */}
      <div className="flex gap-3 items-center text-xs flex-wrap">
        <label className="inline-flex items-center gap-1.5">
          <span className="opacity-70">Ficha:</span>
          <select className="cpv2-select" value={ficha} onChange={(e) => setFicha(e.target.value)}>
            {FICHAS.map((f) => <option key={f || 'todas'} value={f}>{f || 'Todas'}</option>)}
          </select>
        </label>
        <label className="inline-flex items-center gap-1.5">
          <span className="opacity-70">Distribuidora:</span>
          <input className="cpv2-input" placeholder="ex.: EQUATORIAL" value={dist} onChange={(e) => setDist(e.target.value)} />
        </label>
        <span className="opacity-50">Motor F02 (desvio de consumo) sobre a base Acer (FATURA_ACER_DADOS_EXTRAIDOS) · ressarcimento estimado 100% (valor cheio).</span>
      </div>

      {erro && <div className="text-sm text-[var(--danger)]">{erro}</div>}
      {loading ? (
        <div className="text-sm opacity-60 py-8 text-center">Carregando apontamentos da Acer…</div>
      ) : (
        <div className="overflow-x-auto rounded-lg border border-[var(--cpv2-border)]">
          <table className="w-full text-xs">
            <thead className="bg-[var(--cpv2-surface-2)]">
              <tr>
                {COLS.map((c) => (
                  <th key={c.label} onClick={() => toggleSort(c.key)}
                    className="px-3 py-2 text-center whitespace-nowrap select-none"
                    style={{ cursor: c.key ? 'pointer' : 'default' }}>
                    {c.label}{c.key ? (sort.key === c.key ? (sort.dir === 'asc' ? ' ▲' : ' ▼') : ' ⇅') : ''}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.length === 0 && (
                <tr><td colSpan={COLS.length} className="px-3 py-8 text-center opacity-50">Nenhum apontamento da Acer com esse filtro.</td></tr>
              )}
              {pag.itens.map((r) => {
                const link = pdfLink(r.link_fatura);
                return (
                  <tr key={r.id} className="border-t border-[var(--cpv2-border)] hover:bg-[var(--cpv2-surface-2)] cursor-pointer"
                    onClick={(e) => { if (e.target.closest('button, a, select, input')) return; setModalFatura({ ...r, fonte: 'acer' }); }}
                    title="Clique p/ abrir a análise completa da fatura">
                    <td className="px-3 py-2 text-center font-mono whitespace-nowrap">{r.uc}</td>
                    <td className="px-3 py-2 text-center">{r.distribuidora}</td>
                    <td className="px-3 py-2 text-center whitespace-nowrap">{r.mes_ref}</td>
                    <td className="px-3 py-2 text-center">{r.grupo_tarifario}</td>
                    <td className="px-3 py-2 text-center tabular-nums">{num(r.kwh_total)}</td>
                    <td className="px-3 py-2 text-center tabular-nums">{brl(r.valor_energia_ativa)}</td>
                    <td className="px-3 py-2 text-center tabular-nums font-semibold" style={{ color: r.desvio_pct_max >= 100 ? 'var(--danger)' : 'var(--warning)' }}>+{pct(r.desvio_pct_max)}</td>
                    <td className="px-3 py-2 text-center whitespace-nowrap">{r.fichas_aplicadas}</td>
                    <td className="px-3 py-2 text-center tabular-nums font-semibold" style={{ color: '#1f9d6b' }}>{brl(r.ressarcimento_estimado)}</td>
                    <td className="px-3 py-2 text-center whitespace-nowrap">
                      {(() => {
                        const cod = String(r.fichas_aplicadas || '').split(',')[0].trim().toUpperCase();
                        return <VereditoAcer faturaId={r.id} codigo={cod} inicial={r.veredito_json?.[cod]} onSalvo={aplicarVeredito} />;
                      })()}
                    </td>
                    <td className="px-3 py-2 text-center whitespace-nowrap">
                      <button onClick={() => setReqRow(r)} className="cpv2-btn cpv2-btn--primary mr-1" title="Gerar requisição a partir deste apontamento">📝</button>
                      <button onClick={() => setDetalhe(r)} className="cpv2-btn cpv2-btn--ghost mr-1" title="Analisar UC: gráfico do histórico + todas as faturas">📊 Analisar UC</button>
                      {link ? <a href={link} target="_blank" rel="noreferrer" className="cpv2-btn cpv2-btn--ghost" title="Abrir PDF da fatura">📄</a> : <span className="opacity-40">—</span>}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          <Paginacao pag={pag} onPagina={setPagina} rotulo="apontamentos" />
        </div>
      )}
      {!loading && rows.length > 0 && (
        <div className="text-[11px] opacity-50">{num(sorted.length)} apontamentos exibidos (ordenados por ressarcimento). 📝 gera requisição · 📄 abre o PDF da fatura.</div>
      )}

      {reqRow && (
        <CriarRequisicaoAcerModal
          row={reqRow}
          onClose={() => setReqRow(null)}
          onCreated={(res) => {
            const id = reqRow.id;
            setReqRow(null);
            setFeitas((s) => new Set(s).add(id));
            setOkMsg(`Requisição criada${res?.id_requisicao ? ` (#${res.id_requisicao})` : ''} para a UC ${reqRow.uc}.`);
            setTimeout(() => setOkMsg(''), 6000);
          }}
        />
      )}

      {detalhe && <DetalheUCAcerModal row={detalhe} onClose={() => setDetalhe(null)} />}

      {modalFatura && (
        <ModalFaturaMontada row={modalFatura} onClose={() => setModalFatura(null)} />
      )}

      {regrasAberto && (
        <RegrasModal conjunto="acer" titulo="Regras aplicadas às faturas da Acer" onClose={() => setRegrasAberto(false)}
          onSalvo={() => { setRegrasAberto(false); setVersaoRegras((v) => v + 1); }} />
      )}
    </div>
  );
}

// Modal "Analisar UC" — gráfico do histórico de consumo (recharts) + tabela de TODAS as
// faturas da UC na base Acer, com o mês apontado destacado e a média marcada. Igual ao de Água.
function DetalheUCAcerModal({ row, onClose }) {
  const [serie, setSerie] = useState(null);
  const [erro, setErro] = useState('');
  useEffect(() => {
    apiClient.get('/api/v1/acer/uc-historico', { params: { uc: row.uc } })
      .then(({ data }) => setSerie(data?.historico || []))
      .catch(() => { setErro('Falha ao carregar histórico.'); setSerie([]); });
  }, [row.uc]);

  const media = useMemo(() => {
    const vs = (serie || []).map((h) => Number(h.kwh_total || 0)).filter((v) => v > 0);
    if (!vs.length) return 0;
    return vs.reduce((a, b) => a + b, 0) / vs.length;
  }, [serie]);

  const dados = (serie || []).map((h) => ({
    mes: h.mes, kwh: Number(h.kwh_total || 0), ea: Number(h.valor_energia_ativa || 0),
    total: Number(h.valor_total_fatura || 0), link: pdfLink(h.link_fatura),
    apontado: h.mes === row.mes_ref,
  }));
  const links = dados.filter((d) => d.link);
  const copiarLinks = () => {
    const txt = dados.filter((d) => d.link).map((d) => `${d.mes}\t${d.link}`).join('\n');
    navigator.clipboard?.writeText(txt);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" onClick={onClose}>
      <div className="w-full max-w-4xl max-h-[92vh] overflow-y-auto p-5 rounded-xl"
        style={{ background: 'var(--cpv2-surface, var(--card, #fff))', border: '1px solid var(--cpv2-border, #ddd)', boxShadow: '0 12px 48px rgba(0,0,0,0.35)' }}
        onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between mb-1">
          <h3 className="text-lg font-bold">📊 Análise da UC {row.uc} — {row.distribuidora}</h3>
          <button onClick={onClose} className="cpv2-btn cpv2-btn--ghost">✕</button>
        </div>
        <div className="flex items-center justify-between gap-2 mb-3">
          <div className="text-xs opacity-60">
            Todas as faturas da UC na base Acer · média {num(media)} kWh · {dados.length} meses · mês apontado: {row.mes_ref} · {links.length} c/ link
          </div>
          {links.length > 0 && (
            <button onClick={copiarLinks} className="cpv2-btn cpv2-btn--ghost whitespace-nowrap" title="Copiar mês + link de todas as faturas">📋 Copiar links ({links.length})</button>
          )}
        </div>
        {erro && <div className="text-sm text-[var(--danger)]">{erro}</div>}
        {serie === null ? (
          <div className="opacity-60 py-8 text-center text-sm">Carregando…</div>
        ) : (
          <>
            <div style={{ width: '100%', height: 260 }}>
              <ResponsiveContainer>
                <ComposedChart data={dados} margin={{ top: 10, right: 10, left: 0, bottom: 30 }}>
                  <CartesianGrid strokeDasharray="3 3" opacity={0.15} />
                  <XAxis dataKey="mes" tick={{ fontSize: 9 }} angle={-60} textAnchor="end" interval={Math.max(0, Math.floor(dados.length / 24))} height={50} />
                  <YAxis tick={{ fontSize: 10 }} />
                  <Tooltip formatter={(v) => [`${num(v)} kWh`, 'consumo']} />
                  <ReferenceLine y={media} stroke="#f59e0b" strokeDasharray="4 4" label={{ value: `média ${num(media)}`, fontSize: 10, fill: '#f59e0b', position: 'insideTopLeft' }} />
                  <Bar dataKey="kwh">
                    {dados.map((d, i) => <Cell key={i} fill={d.apontado ? '#dc2626' : 'var(--cpv2-border)'} />)}
                  </Bar>
                </ComposedChart>
              </ResponsiveContainer>
            </div>
            <details className="mt-3 rounded border border-[var(--cpv2-border)]" open>
              <summary className="cursor-pointer select-none px-3 py-2 text-xs font-semibold flex items-center gap-2">
                📄 Faturas da UC ({dados.length}) · {links.length} com link
              </summary>
              <div className="border-t border-[var(--cpv2-border)] overflow-x-auto">
                <table className="w-full text-xs">
                  <thead className="bg-[var(--cpv2-surface-2)]"><tr>
                    {['Mês ref', 'Consumo kWh', 'vs média', 'Energia (R$)', 'Total (R$)', 'Status', 'Fatura'].map((h) => <th key={h} className="px-3 py-1.5 text-left">{h}</th>)}
                  </tr></thead>
                  <tbody>
                    {dados.map((d, i) => (
                      <tr key={i} className="border-t border-[var(--cpv2-border)]" style={d.apontado ? { background: 'color-mix(in srgb, #dc2626 10%, transparent)' } : undefined}>
                        <td className="px-3 py-1.5 font-mono">{d.mes}</td>
                        <td className="px-3 py-1.5 text-right tabular-nums font-semibold">{num(d.kwh)}</td>
                        <td className="px-3 py-1.5 text-right tabular-nums">{media > 0 ? `${d.kwh >= media ? '+' : ''}${num((d.kwh - media) / media * 100)}%` : '—'}</td>
                        <td className="px-3 py-1.5 text-right tabular-nums">{brl(d.ea)}</td>
                        <td className="px-3 py-1.5 text-right tabular-nums opacity-70">{brl(d.total)}</td>
                        <td className="px-3 py-1.5">{d.apontado ? <span style={{ color: '#dc2626' }} className="font-semibold">apontado</span> : <span className="opacity-50">—</span>}</td>
                        <td className="px-3 py-1.5">{d.link ? <a href={d.link} target="_blank" rel="noreferrer" className="text-[#7c6f9c] underline">📄 abrir</a> : <span className="opacity-40">—</span>}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </details>
          </>
        )}
      </div>
    </div>
  );
}

// Modal de criação de requisição — MESMO endpoint/campos do fluxo de energia
// (POST /api/v1/requisicoes, FormData), populado a partir do apontamento Acer.
// NÃO envia fatura_id (o id é da FATURA_ACER_DADOS_EXTRAIDOS e colidiria com a FDE);
// o link do PDF vai na descrição. cod_cliente = 2028 → backend resolve o nome pela Tab_Empresa.
function CriarRequisicaoAcerModal({ row, onClose, onCreated }) {
  const [tipos, setTipos] = useState([]);
  const [subtipos, setSubtipos] = useState([]);
  // média/excedente derivados do consumo e do desvio do motor:
  //   desvio% = (consumo - média)/média  →  média = consumo/(1+dv)  ·  excedente = consumo - média
  const _kwh = Number(row.kwh_total || 0);
  const _dv = Number(row.desvio_pct_max || 0) / 100;
  const _media = _dv > -1 ? _kwh / (1 + _dv) : 0;
  const _exc = Math.max(0, _kwh - _media);
  const _tarifa = _kwh > 0 ? Number(row.valor_energia_ativa || 0) / _kwh : 0;
  const descricaoPadrao = [
    `═══ APONTAMENTO ${row.fichas_aplicadas || 'F02'} — ENERGIA (Acer) ═══`,
    `Cliente: ASSOCIACAO DE C. E. R. ACER`,
    `UC: ${row.uc}`,
    `Grupo/Modalidade: ${row.grupo_tarifario || '—'}`,
    `Fichas aplicadas: ${row.fichas_aplicadas || 'F02'}`,
    ``,
    `─── Desvio de consumo ───`,
    `Consumo do mês: ${num(_kwh)} kWh`,
    `Média histórica (estimada): ${num(_media)} kWh`,
    `Excedente sobre a média: ${num(_exc)} kWh`,
    `Desvio sobre a média: +${pct(row.desvio_pct_max)}`,
    ``,
    `─── Ressarcimento ───`,
    `Tarifa de energia aplicada: ${brl(_tarifa)}/kWh`,
    `Base de energia (R$): ${brl(row.valor_energia_ativa)}`,
    `Ressarcimento estimado: ${brl(row.ressarcimento_estimado)} (100%, valor cheio)`,
    `  (excedente × tarifa de energia)`,
    ``,
    `═══ FONTES ═══`,
    `Distribuidora: ${row.distribuidora || '—'}`,
    `Mês de referência: ${row.mes_ref}`,
    `Fatura (PDF): ${pdfLink(row.link_fatura)}`,
  ].join('\n');

  const [form, setForm] = useState({
    uc: String(row.uc || '').trim(),
    concessionaria: row.distribuidora || '',
    cliente: 'ASSOCIACAO DE C. E. R. ACER',
    mes_ref: row.mes_ref || '',
    id_tipo_irregularidade: '',
    id_subtipo_irregularidade: '',
    valor_estimado: fmtBR(row.ressarcimento_estimado),
    descricao: descricaoPadrao,
  });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const upd = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));

  useEffect(() => {
    apiClient.get('/api/v1/tipos-irregularidade')
      .then((r) => {
        const list = Array.isArray(r.data) ? r.data : (r.data?.rows ?? r.data?.tipos ?? []);
        setTipos(list);
        if (list[0]) setForm((f) => ({ ...f, id_tipo_irregularidade: String(list[0].id ?? list[0].id_tipo_irregularidade ?? '') }));
      })
      .catch(() => setTipos([]));
  }, []);
  useEffect(() => {
    const t = form.id_tipo_irregularidade;
    if (!t) { setSubtipos([]); return; }
    apiClient.get(`/api/v1/tipos-irregularidade/${t}/subtipos`)
      .then((r) => {
        const list = Array.isArray(r.data) ? r.data : (r.data?.rows ?? r.data?.subtipos ?? []);
        setSubtipos(list);
        if (list[0]) setForm((f) => ({ ...f, id_subtipo_irregularidade: String(list[0].id ?? list[0].id_subtipo_irregularidade ?? '') }));
      })
      .catch(() => setSubtipos([]));
  }, [form.id_tipo_irregularidade]);

  const submit = useCallback(async () => {
    setSaving(true); setError('');
    try {
      const valorNum = parseBR(form.valor_estimado);
      if (!(valorNum > 0)) { setError('Valor estimado precisa ser maior que zero.'); setSaving(false); return; }
      const valorBR = fmtBR(valorNum);
      const raw = String(form.mes_ref || '').trim();
      let mes = null, ano = null;
      const m1 = raw.match(/^(\d{4})-(\d{1,2})/); const m2 = raw.match(/^(\d{1,2})\/(\d{4})$/);
      if (m1) { ano = m1[1]; mes = m1[2].padStart(2, '0'); } else if (m2) { ano = m2[2]; mes = m2[1].padStart(2, '0'); }
      if (!mes || !ano) { const h = new Date(); mes = String(h.getMonth() + 1).padStart(2, '0'); ano = String(h.getFullYear()); }
      const periodosJSON = JSON.stringify([{ mes, ano }]);

      const fd = new FormData();
      fd.append('uc', form.uc);
      fd.append('concessionaria', form.concessionaria);
      fd.append('cliente', form.cliente);
      fd.append('cod_cliente', String(ACER_COD_EMPRESA)); // backend resolve nome pela Tab_Empresa
      fd.append('mes_ref', form.mes_ref);
      fd.append('id_tipo_irregularidade', form.id_tipo_irregularidade);
      fd.append('idTipoIrregularidade', form.id_tipo_irregularidade);
      fd.append('id_subtipo_irregularidade', form.id_subtipo_irregularidade);
      fd.append('idSubtipoIrregularidade', form.id_subtipo_irregularidade);
      fd.append('descricao', form.descricao);
      fd.append('descricaoIrregularidade', form.descricao);
      fd.append('periodosIrregularidade', periodosJSON);
      fd.append('periodos', periodosJSON);
      fd.append('valor_estimado', valorBR);
      fd.append('ressarcimentoEstimado', valorBR);
      fd.append('fichas', row.fichas_aplicadas || 'F02');
      // NÃO enviar fatura_id (id é da tabela Acer, colidiria com a FDE); link vai na descrição.
      fd.append('analise_ia', JSON.stringify({ origem: 'acer', fatura_acer_id: row.id, desvio_pct: row.desvio_pct_max, kwh_total: row.kwh_total, link: pdfLink(row.link_fatura) }));

      const res = await apiClient.post('/api/v1/requisicoes', fd, { headers: { 'Content-Type': 'multipart/form-data' } });
      onCreated?.(res?.data);
    } catch (e) {
      const err = e?.response?.data;
      setError(err?.error ? (err.missing_fields ? `${err.error}: ${err.missing_fields.join(', ')}` : err.error) : 'Falha ao criar requisição.');
    } finally { setSaving(false); }
  }, [form, row, onCreated]);

  const tid = (t) => String(t.id ?? t.id_tipo_irregularidade ?? '');
  const sid = (s) => String(s.id ?? s.id_subtipo_irregularidade ?? '');
  const tlabel = (t) => t.nome ?? t.descricao ?? t.tipo ?? tid(t);
  const slabel = (s) => s.nome ?? s.descricao ?? s.subtipo ?? sid(s);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" onClick={onClose}>
      <div className="w-full max-w-2xl max-h-[90vh] overflow-y-auto p-5 rounded-xl"
        style={{ background: 'var(--cpv2-surface, var(--card, #fff))', border: '1px solid var(--cpv2-border, #ddd)', boxShadow: '0 12px 48px rgba(0,0,0,0.35)' }}
        onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between mb-3">
          <h3 className="text-lg font-bold">🅰️ Gerar requisição — UC {row.uc}</h3>
          <button onClick={onClose} className="cpv2-btn cpv2-btn--ghost">✕</button>
        </div>
        {error && <div className="text-sm text-[var(--danger)] mb-2">{error}</div>}
        <div className="grid grid-cols-2 gap-3 text-xs">
          <Field label="UC" value={form.uc} onChange={upd('uc')} />
          <Field label="Concessionária" value={form.concessionaria} onChange={upd('concessionaria')} />
          <Field label="Cliente" value={form.cliente} onChange={upd('cliente')} />
          <Field label="Mês de referência" value={form.mes_ref} onChange={upd('mes_ref')} />
          <label className="flex flex-col gap-1">
            <span className="opacity-70">Tipo de irregularidade</span>
            <select className="cpv2-select" value={form.id_tipo_irregularidade} onChange={upd('id_tipo_irregularidade')}>
              {tipos.map((t) => <option key={tid(t)} value={tid(t)}>{tlabel(t)}</option>)}
            </select>
          </label>
          <label className="flex flex-col gap-1">
            <span className="opacity-70">Subtipo</span>
            <select className="cpv2-select" value={form.id_subtipo_irregularidade} onChange={upd('id_subtipo_irregularidade')}>
              {subtipos.map((s) => <option key={sid(s)} value={sid(s)}>{slabel(s)}</option>)}
            </select>
          </label>
          <label className="flex flex-col gap-1 col-span-2">
            <span className="opacity-70">Valor estimado (R$)</span>
            <input className="cpv2-input" value={form.valor_estimado} onChange={upd('valor_estimado')} />
          </label>
          <label className="flex flex-col gap-1 col-span-2">
            <span className="opacity-70">Descrição da irregularidade</span>
            <textarea className="cpv2-input font-mono text-[11px]" rows={8} value={form.descricao} onChange={upd('descricao')} />
          </label>
        </div>
        <div className="flex justify-end gap-2 mt-4">
          <button onClick={onClose} className="cpv2-btn cpv2-btn--ghost">Cancelar</button>
          <button onClick={submit} disabled={saving} className="cpv2-btn cpv2-btn--primary">
            {saving ? 'Criando…' : 'Criar requisição'}
          </button>
        </div>
      </div>
    </div>
  );
}

function Field({ label, value, onChange }) {
  return (
    <label className="flex flex-col gap-1">
      <span className="opacity-70">{label}</span>
      <input className="cpv2-input" value={value} onChange={onChange} />
    </label>
  );
}

function Kpi({ label, valor, cor }) {
  return (
    <div className="rounded-lg border border-[var(--cpv2-border)] px-4 py-3 min-w-[160px]">
      <div className="text-[10px] uppercase tracking-wide opacity-60">{label}</div>
      <div className="text-lg font-bold" style={{ color: cor }}>{valor}</div>
    </div>
  );
}
