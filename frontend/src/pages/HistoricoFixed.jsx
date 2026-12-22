// src/pages/HistoricoFixed.jsx
// Tela /historico — consome /api/v2/historico (banco refatorado).
// Colunas: Data | Processo | UC | Cliente | Distribuidora | Instância | Etapa | Status | Aprovação | Comentário | Usuário | Ações
import React, { useMemo, useState } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Search as SearchIcon, RefreshCcw, Download } from 'lucide-react';
import { getHistoricoGlobal } from '../services/processoV2Service.js';
import { useDebounce } from '../hooks/useDebounce.js';

const POR_PAGINA = 100;

const extrair = (v) => {
  if (v == null) return '';
  if (typeof v === 'string') return v;
  if (typeof v === 'object' && 'String' in v) return v.Valid ? (v.String ?? '') : '';
  if (typeof v === 'object' && 'Value' in v) return v.Value ?? '';
  try { return String(v); } catch { return ''; }
};

// Recebe item do /api/v2/historico (instancia/etapa/status/aprovacao são {id, nome} ou null)
function normalizeHistItem(it) {
  const refNome = (r) => (r && typeof r === 'object') ? (r.nome || '') : '';
  return {
    id: it.id_historico,
    processoId: it.id_processo,
    codigoPublico: it.codigo_publico || '',
    uc: extrair(it.uc),
    cliente: extrair(it.cliente),
    distribuidora: extrair(it.distribuidora),
    instancia: refNome(it.instancia) || '—',
    etapa: refNome(it.etapa) || '—',
    status: refNome(it.status) || '—',
    aprovacao: refNome(it.aprovacao) || '',
    tipoMovimentacao: it.tipo_movimentacao || '',
    comentario: extrair(it.comentario),
    mailGraphMessageId: extrair(it.mail_graph_message_id),
    usuario: it.usuario?.nome || '',
    data: it.data_movimentacao,
  };
}

function openMailShortcut(mailGraphMessageId) {
  const id = String(mailGraphMessageId || '').trim();
  if (!id) return;
  window.location.href = `/caixa-de-email?messageId=${encodeURIComponent(id)}`;
}

function fmtDateBR(iso) {
  if (!iso) return '';
  try {
    const d = new Date(iso);
    if (isNaN(d.getTime())) return iso;
    const dd = String(d.getDate()).padStart(2, '0');
    const mm = String(d.getMonth() + 1).padStart(2, '0');
    const yyyy = d.getFullYear();
    const hh = String(d.getHours()).padStart(2, '0');
    const mi = String(d.getMinutes()).padStart(2, '0');
    return `${dd}/${mm}/${yyyy} ${hh}:${mi}`;
  } catch { return iso; }
}

export default function HistoricoFixed() {
  const [q, setQ] = useState('');
  const [fIni, setFIni] = useState('');
  const [fFim, setFFim] = useState('');
  const [fDist, setFDist] = useState('');
  const [fInstancia, setFInstancia] = useState('');
  const [fEtapa, setFEtapa] = useState('');
  const [fStatus, setFStatus] = useState('');
  const [fUC, setFUC] = useState('');
  const [fProc, setFProc] = useState('');

  // Filtro e página no servidor: a busca vale para TODO o histórico (antes só para os 2.000 mais recentes)
  const filtrosTela = JSON.stringify({
    q: q.trim() || undefined, ini: fIni || undefined, fim: fFim || undefined,
    distribuidora: fDist.trim() || undefined, instancia_nome: fInstancia.trim() || undefined,
    etapa_nome: fEtapa.trim() || undefined, status_nome: fStatus.trim() || undefined,
    uc: fUC.trim() || undefined, processo: fProc.trim() || undefined,
  });
  const filtros = useDebounce(filtrosTela, 400);
  const [pag, setPag] = useState({ filtros: '', n: 1 });
  const page = pag.filtros === filtros ? pag.n : 1; // filtro novo → 1ª página
  const irPara = (n) => setPag({ filtros, n });
  const { data, isLoading, isFetching, error, refetch } = useQuery({
    queryKey: ['v2', 'historico-global', filtros, page],
    queryFn: () => getHistoricoGlobal({ ...JSON.parse(filtros), page, limit: POR_PAGINA }),
    placeholderData: keepPreviousData,
  });
  const linhas = useMemo(() => (data?.items || []).map(normalizeHistItem), [data]);
  const total = data?.total || 0;
  const totalPaginas = Math.max(1, Math.ceil(total / POR_PAGINA));

  const [exportando, setExportando] = useState(false);
  const [erroExport, setErroExport] = useState('');
  const handleExportCsv = async () => {
    setExportando(true);
    setErroExport('');
    try {
      const { items = [] } = await getHistoricoGlobal({ ...JSON.parse(filtros), limit: 50000 });
      gerarCsv(items.map(normalizeHistItem));
    } catch (e) {
      setErroExport(`Não consegui exportar: ${e?.message || e}`);
    } finally {
      setExportando(false);
    }
  };
  const gerarCsv = (registros) => {
    const headers = [
      'Data', 'Processo', 'Código Público', 'UC', 'Cliente', 'Distribuidora',
      'Instância', 'Etapa', 'Status', 'Aprovação', 'Comentário', 'Usuário',
    ];
    const sep = ';';
    const esc = (v) => {
      const s = v == null ? '' : String(v);
      return /[";\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    };
    const lines = [headers.join(sep)];
    for (const r of registros) {
      lines.push([
        esc(fmtDateBR(r.data)),
        esc(r.processoId),
        esc(r.codigoPublico),
        esc(r.uc),
        esc(r.cliente),
        esc(r.distribuidora),
        esc(r.instancia),
        esc(r.etapa),
        esc(r.status),
        esc(r.aprovacao),
        esc(r.comentario),
        esc(r.usuario),
      ].join(sep));
    }
    const blob = new Blob(['\uFEFF' + lines.join('\n')], { type: 'text/csv;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `historico_${new Date().toISOString().slice(0,10)}.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
  };

  if (isLoading) return <div className="p-6"><span className="sap-loading">Carregando histórico…</span></div>;
  if (error) return (
    <div className="p-6 text-[var(--danger)]">
      Não foi possível carregar o histórico: {error.message}
      <div className="mt-3">
        <button
          onClick={() => refetch()}
          className="inline-flex items-center gap-2 px-3 py-2 rounded border panel-border panel-bg-60"
        >
          <RefreshCcw size={16} /> Tentar novamente
        </button>
      </div>
    </div>
  );

  return (
    <div className="p-4 md:p-6">
      <div className="mb-3 flex flex-col gap-3">
        <h1 className="text-2xl font-extrabold">Histórico</h1>

        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-2">
          <div className="flex items-center gap-2">
            <SearchIcon size={16} className="opacity-70" />
            <input
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Busca livre… (cliente, UC, comentário, etc.)"
              className="flex-1 px-3 py-2 rounded border panel-border panel-bg-60"
            />
          </div>

          <div className="flex items-center gap-2">
            <span className="text-xs opacity-70 min-w-16">Data inicial</span>
            <input
              type="date"
              value={fIni}
              onChange={(e) => setFIni(e.target.value)}
              className="flex-1 px-3 py-2 rounded border panel-border panel-bg-60"
            />
          </div>

          <div className="flex items-center gap-2">
            <span className="text-xs opacity-70 min-w-16">Data final</span>
            <input
              type="date"
              value={fFim}
              onChange={(e) => setFFim(e.target.value)}
              className="flex-1 px-3 py-2 rounded border panel-border panel-bg-60"
            />
          </div>

          <div className="flex items-center gap-2">
            <button
              onClick={() => {
                setQ(''); setFIni(''); setFFim(''); setFDist('');
                setFInstancia(''); setFEtapa(''); setFStatus('');
                setFUC(''); setFProc('');
              }}
              className="px-3 py-2 rounded border panel-border panel-bg-60"
              title="Limpar filtros"
            >
              <RefreshCcw size={16} />
            </button>
            <button
              onClick={handleExportCsv}
              disabled={exportando || !total}
              className="px-3 py-2 rounded bg-[var(--accent)] text-[var(--fg)] flex items-center gap-2"
              title="Exportar CSV"
            >
              <Download size={16} /> {exportando ? 'Exportando…' : 'Exportar'}
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 xl:grid-cols-6 gap-2">
          <input
            value={fDist}
            onChange={(e) => setFDist(e.target.value)}
            placeholder="Distribuidora…"
            className="px-3 py-2 rounded border panel-border panel-bg-60"
          />
          <input
            value={fInstancia}
            onChange={(e) => setFInstancia(e.target.value)}
            placeholder="Instância (Distribuidora/Ouvidoria/ANEEL/SMA)…"
            className="px-3 py-2 rounded border panel-border panel-bg-60"
          />
          <input
            value={fEtapa}
            onChange={(e) => setFEtapa(e.target.value)}
            placeholder="Etapa (Reclamação/Conciliação/…)…"
            className="px-3 py-2 rounded border panel-border panel-bg-60"
          />
          <input
            value={fStatus}
            onChange={(e) => setFStatus(e.target.value)}
            placeholder="Status…"
            className="px-3 py-2 rounded border panel-border panel-bg-60"
          />
          <input
            value={fUC}
            onChange={(e) => setFUC(e.target.value)}
            placeholder="UC…"
            className="px-3 py-2 rounded border panel-border panel-bg-60"
          />
          <input
            value={fProc}
            onChange={(e) => setFProc(e.target.value)}
            placeholder="ID do processo…"
            className="px-3 py-2 rounded border panel-border panel-bg-60"
          />
        </div>
      </div>

      {erroExport && <div className="mb-2 text-sm text-[var(--danger)]" role="alert">{erroExport}</div>}
      <div className="mb-2 flex items-center gap-3 text-sm">
        <button type="button" className="px-3 py-1 rounded border panel-border panel-bg-60" disabled={page <= 1} onClick={() => irPara(page - 1)}>← Anterior</button>
        <span>Página {page} de {totalPaginas} · {total.toLocaleString('pt-BR')} movimentação(ões){isFetching ? ' · atualizando…' : ''}</span>
        <button type="button" className="px-3 py-1 rounded border panel-border panel-bg-60" disabled={page >= totalPaginas} onClick={() => irPara(page + 1)}>Próxima →</button>
      </div>

      <div className="border border-dashed border-[var(--border)] rounded-md overflow-auto">
        <table className="min-w-full text-[12px] border-collapse">
          <thead className="bg-[var(--panel-processos)]/60 sticky top-0">
            <tr>
              <th className="px-2 py-2 border border-[var(--border)] text-left">Data</th>
              <th className="px-2 py-2 border border-[var(--border)] text-left">Processo</th>
              <th className="px-2 py-2 border border-[var(--border)] text-left">UC</th>
              <th className="px-2 py-2 border border-[var(--border)] text-left">Cliente</th>
              <th className="px-2 py-2 border border-[var(--border)] text-left">Distribuidora</th>
              <th className="px-2 py-2 border border-[var(--border)] text-left">Instância</th>
              <th className="px-2 py-2 border border-[var(--border)] text-left">Etapa</th>
              <th className="px-2 py-2 border border-[var(--border)] text-left">Status</th>
              <th className="px-2 py-2 border border-[var(--border)] text-left">Aprovação</th>
              <th className="px-2 py-2 border border-[var(--border)] text-left">Comentário</th>
              <th className="px-2 py-2 border border-[var(--border)] text-left">Usuário</th>
              <th className="px-2 py-2 border border-[var(--border)] text-left">Ações</th>
            </tr>
          </thead>
          <tbody>
            {linhas.map((r) => (
              <tr key={r.id} className="odd:bg-[rgba(255,255,255,0.02)]">
                <td className="px-2 py-1 border border-[var(--border)] whitespace-nowrap">{fmtDateBR(r.data) || '-'}</td>
                <td className="px-2 py-1 border border-[var(--border)]">{r.codigoPublico || r.processoId || '-'}</td>
                <td className="px-2 py-1 border border-[var(--border)]">{r.uc || '-'}</td>
                <td className="px-2 py-1 border border-[var(--border)]">{r.cliente || '-'}</td>
                <td className="px-2 py-1 border border-[var(--border)]">{r.distribuidora || '-'}</td>
                <td className="px-2 py-1 border border-[var(--border)]">{r.instancia}</td>
                <td className="px-2 py-1 border border-[var(--border)]">{r.etapa}</td>
                <td className="px-2 py-1 border border-[var(--border)]">{r.status}</td>
                <td className="px-2 py-1 border border-[var(--border)]">
                  {r.aprovacao ? (
                    <span className={`px-1.5 py-0.5 rounded text-[11px] ${
                      r.aprovacao === 'Deferido' ? 'bg-[color-mix(in_srgb,var(--success)_20%,transparent)] text-[var(--success)]' :
                      r.aprovacao === 'Indeferido' ? 'bg-[color-mix(in_srgb,var(--danger)_20%,transparent)] text-[var(--danger)]' : ''
                    }`}>
                      {r.aprovacao}
                    </span>
                  ) : '-'}
                </td>
                <td className="px-2 py-1 border border-[var(--border)] max-w-[480px] whitespace-pre-wrap break-words">
                  {r.comentario || '-'}
                </td>
                <td className="px-2 py-1 border border-[var(--border)]">{r.usuario || '-'}</td>
                <td className="px-2 py-1 border border-[var(--border)]">
                  {r.mailGraphMessageId ? (
                    <button
                      type="button"
                      onClick={() => openMailShortcut(r.mailGraphMessageId)}
                      className="px-2 py-1 rounded border panel-border panel-bg-60 hover:bg-[var(--hover)] text-[11px]"
                    >
                      Abrir e-mail
                    </button>
                  ) : (
                    '-'
                  )}
                </td>
              </tr>
            ))}
            {!linhas.length && (
              <tr>
                <td className="px-2 py-4 text-center opacity-70" colSpan={12}>
                  Nenhum registro encontrado com os filtros atuais.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
