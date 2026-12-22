// src/pages/analiseDesvio/CriarRequisicaoModal.jsx
import { useEffect, useMemo, useState, useCallback } from 'react';
import apiClient from '../../services/apiClient';
import { getDecisao, getNomeEmpresa } from './comum.js';

/* ────────────────────────────────────────────────────────────────────────────
   Modal Criar Requisição — pré-preenchido com fatura + análise
   ──────────────────────────────────────────────────────────────────────────── */

// Mapeamento padrão ficha F01-F05 → id_tipo_irregularidade + id_subtipo_irregularidade
// das tabelas DM_TIPO_IRREGULARIDADE / DM_SUBTIPO_IRREGULARIDADE.
// Mantém o backend feliz com IDs reais e deixa as fichas (F02/F03) viverem na
// descrição/comentário da requisição, sem virar "tipo de irregularidade".
export const FICHA_PARA_IRREGULARIDADE = {
  F01: { id_tipo: 7, nome_tipo: 'LEITURA',     id_subtipo: 11, nome_subtipo: 'Erro de leitura' },
  F02: { id_tipo: 3, nome_tipo: 'CONSUMO',     id_subtipo: 5,  nome_subtipo: 'Elevado' },
  F03: { id_tipo: 5, nome_tipo: 'FATURAMENTO', id_subtipo: 12, nome_subtipo: 'Faturado por média' },
  F04: { id_tipo: 7, nome_tipo: 'LEITURA',     id_subtipo: 20, nome_subtipo: 'Medidor queimado' },
  F05: { id_tipo: 7, nome_tipo: 'LEITURA',     id_subtipo: 29, nome_subtipo: 'Sem leitura' },
};

export const IRREGULARIDADE_DEFAULT = { id_tipo: 5, nome_tipo: 'FATURAMENTO', id_subtipo: 14, nome_subtipo: 'Tarifa indevida' };

export function CriarRequisicaoModal({ row, onClose, onCreated }) {
  const decisao = getDecisao(row);
  const fichasIA = decisao?.fichas_confirmadas ?? [];
  const valorFatura = Number(row?.valor ?? row?.RS_Total_Fatura ?? 0);
  const pctRess = Number(decisao?.percentual_ressarcimento ?? 0);
  const valorEstimado = (valorFatura * pctRess) / 100;

  // Resolve tipo+subtipo padrão a partir da primeira ficha confirmada
  const fichaPrincipal = String(fichasIA[0] ?? '').toUpperCase().trim();
  const irregularidadePadrao = FICHA_PARA_IRREGULARIDADE[fichaPrincipal] ?? IRREGULARIDADE_DEFAULT;

  // Listas de tipos/subtipos do banco (DM_TIPO_IRREGULARIDADE / DM_SUBTIPO_IRREGULARIDADE)
  // — usuário pode alterar a sugestão padrão via dropdown.
  const [tiposLista, setTiposLista] = useState([]);
  const [subtiposLista, setSubtiposLista] = useState([]);
  useEffect(() => {
    apiClient.get('/api/v1/tipos-irregularidade')
      .then(r => setTiposLista(Array.isArray(r.data) ? r.data : (r.data?.rows ?? r.data?.tipos ?? [])))
      .catch(() => setTiposLista([]));
  }, []);
  useEffect(() => {
    const tipoId = irregularidadePadrao.id_tipo;
    if (!tipoId) { setSubtiposLista([]); return; }
    apiClient.get(`/api/v1/tipos-irregularidade/${tipoId}/subtipos`)
      .then(r => setSubtiposLista(Array.isArray(r.data) ? r.data : (r.data?.rows ?? r.data?.subtipos ?? [])))
      .catch(() => setSubtiposLista([]));
  }, [irregularidadePadrao.id_tipo]);

  // Formato brasileiro (1.234,56) é o único que o backend parseia corretamente:
  // ele faz ReplaceAll(".","") e depois ReplaceAll(",", "."). Se mandarmos
  // "1234.56" ele vira "123456" (100x o valor). Por isso normalizamos aqui.
  const fmtBR = (n) => {
    const num = Number(n);
    if (!Number.isFinite(num)) return '0,00';
    return num.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  };
  const parseBR = (s) => {
    if (typeof s === 'number') return s;
    const txt = String(s ?? '').trim();
    if (!txt) return 0;
    // Se tem vírgula, é BR: remove pontos (milhar) e troca vírgula por ponto
    if (txt.includes(',')) {
      return Number(txt.replace(/\./g, '').replace(',', '.')) || 0;
    }
    // Sem vírgula: trata o ponto como separador decimal (formato JS)
    return Number(txt) || 0;
  };

  // Formata a justificativa da IA em seções com quebras de linha — antes vinha
  // como um parágrafo único amontoado. Estrutura: diagnóstico em frases curtas,
  // evidências como bullets, recomendação separada.
  const descricaoFormatada = useMemo(() => {
    const partes = [];

    // ─── Diagnóstico ─────────────────────────────────────────────────
    const just = String(decisao?.justificativa ?? '').trim();
    if (just) {
      // Quebra a justificativa em frases (ponto+espaço) e em pipe ' | '
      const frases = just
        .split(/\s\|\s|(?<=[.!?])\s+(?=[A-ZÀ-Ú])/g)
        .map((s) => s.trim())
        .filter(Boolean);
      partes.push('═══ DIAGNÓSTICO ═══');
      frases.forEach((f) => partes.push(f));
      partes.push('');
    }

    // ─── Evidências ──────────────────────────────────────────────────
    partes.push('═══ EVIDÊNCIAS ═══');
    if (fichasIA.length > 0) {
      partes.push(`• Fichas confirmadas pela IA: ${fichasIA.join(', ')}`);
    }
    if (decisao?.confianca_final != null) {
      partes.push(`• Confiança da análise: ${decisao.confianca_final}%`);
    }
    const desv = Number(row?.desvio_pct_max ?? 0);
    if (desv !== 0) {
      partes.push(`• Desvio sobre a média: ${desv > 0 ? '+' : ''}${desv.toFixed(0)}%`);
    }
    if (pctRess > 0) {
      partes.push(`• Percentual de ressarcimento sugerido: ${pctRess}%`);
    }
    if (valorEstimado > 0) {
      partes.push(`• Valor estimado de ressarcimento: R$ ${valorEstimado.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`);
    }
    partes.push('');

    // ─── Recomendação ────────────────────────────────────────────────
    const recom = String(decisao?.recomendacao ?? '').trim();
    if (recom) {
      partes.push('═══ RECOMENDAÇÃO ═══');
      partes.push(recom);
    }

    return partes.join('\n').trim();
  }, [decisao, fichasIA, pctRess, valorEstimado, row]);

  const [form, setForm] = useState({
    // uc = Nº DE INSTALAÇÃO real (recognizable), NÃO o codigo_uc interno (sgeeasy). Antes usava
    // só row.UC (codigo_uc, ex.: 3316) → a requisição não identificava a unidade. Prioriza
    // numero_instalacao (ex.: 990272818), igual ao resto da tela.
    uc: String(row?.numero_instalacao || row?.UC || row?.uc || '').trim(),
    concessionaria: row?.Concessionaria ?? row?.concessionaria ?? '',
    cliente: getNomeEmpresa(row),
    mes_ref: row?.Mes_Ref ?? row?.mes_ref ?? '',
    // tipo_irregularidade/subtipo_irregularidade são os IDs reais das tabelas DM
    // (não a string "F03" — essa vai para o campo `fichas` e para a descrição).
    id_tipo_irregularidade: String(irregularidadePadrao.id_tipo),
    id_subtipo_irregularidade: String(irregularidadePadrao.id_subtipo),
    // Quando IA não sugere percentual, cai no valor total da fatura como fallback
    // — usuário pode editar antes de criar.
    valor_estimado: fmtBR(valorEstimado > 0 ? valorEstimado : valorFatura),
    descricao: descricaoFormatada,
    fichas: fichasIA.join(', '),
  });

  // Quando o usuário troca o tipo no dropdown, recarrega lista de subtipos.
  useEffect(() => {
    const tipoId = form.id_tipo_irregularidade;
    if (!tipoId) { setSubtiposLista([]); return; }
    apiClient.get(`/api/v1/tipos-irregularidade/${tipoId}/subtipos`)
      .then(r => setSubtiposLista(Array.isArray(r.data) ? r.data : (r.data?.rows ?? r.data?.subtipos ?? [])))
      .catch(() => setSubtiposLista([]));
  }, [form.id_tipo_irregularidade]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const upd = (k) => (e) => setForm({ ...form, [k]: e.target.value });

  const handleSubmit = useCallback(async () => {
    setSaving(true); setError('');
    try {
      // Normaliza para BR (1.234,56) — o backend só parseia corretamente
      // esse formato (faz ReplaceAll(".","") + ReplaceAll(",", ".")).
      const valorNum = parseBR(form.valor_estimado);
      if (!(valorNum > 0)) {
        setError('Valor estimado precisa ser maior que zero.');
        setSaving(false);
        return;
      }
      const valorBR = fmtBR(valorNum);

      // periodos_irregularidade é coluna JSON no MySQL — backend espera o
      // formato [{"mes":"08","ano":"2022"}]. Aceita variantes de mes_ref:
      //   "2022-08", "2022-08-01", "08/2022", "AGO/2022".
      const mesRefRaw = String(form.mes_ref ?? '').trim();
      let periodosJSON = '';
      const MES_NOME = { JAN:'01', FEV:'02', MAR:'03', ABR:'04', MAI:'05', JUN:'06',
                         JUL:'07', AGO:'08', SET:'09', OUT:'10', NOV:'11', DEZ:'12' };
      let parsedMes = null, parsedAno = null;
      const m1 = mesRefRaw.match(/^(\d{4})-(\d{1,2})/);              // 2022-08 ou 2022-08-01
      const m2 = mesRefRaw.match(/^(\d{1,2})\/(\d{4})$/);            // 08/2022
      const m3 = mesRefRaw.toUpperCase().match(/^([A-Z]{3})\/(\d{4})$/); // AGO/2022
      if (m1) { parsedAno = m1[1]; parsedMes = m1[2].padStart(2, '0'); }
      else if (m2) { parsedAno = m2[2]; parsedMes = m2[1].padStart(2, '0'); }
      else if (m3 && MES_NOME[m3[1]]) { parsedAno = m3[2]; parsedMes = MES_NOME[m3[1]]; }
      if (parsedMes && parsedAno) {
        periodosJSON = JSON.stringify([{ mes: parsedMes, ano: parsedAno }]);
      }
      // Defesa contra mes_ref vazio/inválido — fallback para mês/ano atuais
      // (evita erro 400 "periodosIrregularidade ausente"; usuário pode corrigir
      // no controle de processos depois). Sem fallback, o submit da Análise de
      // Desvio quebrava sempre que o pipeline não preenchesse mes_ref.
      if (!periodosJSON) {
        const hoje = new Date();
        const mm = String(hoje.getMonth() + 1).padStart(2, '0');
        const aa = String(hoje.getFullYear());
        periodosJSON = JSON.stringify([{ mes: mm, ano: aa }]);
      }

      const fd = new FormData();
      fd.append('uc', form.uc);
      fd.append('concessionaria', form.concessionaria);
      fd.append('cliente', form.cliente);
      fd.append('mes_ref', form.mes_ref);
      // IDs de tipo/subtipo das tabelas DM_TIPO_IRREGULARIDADE / DM_SUBTIPO_*.
      // Antes enviávamos "F03" no campo tipo_irregularidade — string que o
      // backend não aceita (espera id numérico das tabelas DM).
      fd.append('id_tipo_irregularidade', form.id_tipo_irregularidade);
      fd.append('idTipoIrregularidade', form.id_tipo_irregularidade);
      fd.append('id_subtipo_irregularidade', form.id_subtipo_irregularidade);
      fd.append('idSubtipoIrregularidade', form.id_subtipo_irregularidade);
      // Campos com os nomes que o backend exige (descricaoIrregularidade,
      // periodosIrregularidade, ressarcimentoEstimado). Antes mandávamos
      // 'descricao' / 'valor_estimado' e o backend rejeitava com 400.
      fd.append('descricao', form.descricao);                         // legado
      fd.append('descricaoIrregularidade', form.descricao);           // backend
      fd.append('periodosIrregularidade', periodosJSON);              // JSON: [{mes,ano}]
      fd.append('periodos', periodosJSON);                            // alias
      fd.append('valor_estimado', valorBR);                           // legado
      fd.append('ressarcimentoEstimado', valorBR);                    // backend
      // fichas (F02, F03, etc) viram comentário/contexto da requisição —
      // não são "tipo de irregularidade" formal. Vão pro campo `fichas` e
      // estão também na descrição (descricaoFormatada).
      fd.append('fichas', form.fichas);
      fd.append('fatura_id', String(row.id ?? ''));
      fd.append('analise_ia', JSON.stringify(decisao ?? {}));

      const res = await apiClient.post('/api/v1/requisicoes', fd, {
        headers: { 'Content-Type': 'multipart/form-data' },
      });
      onCreated?.(res?.data);
      onClose();
    } catch (e) {
      const apiErr = e?.response?.data;
      const msg = apiErr?.error
        ? (apiErr.missing_fields ? `${apiErr.error}: ${apiErr.missing_fields.join(', ')}` : apiErr.error)
        : 'Falha ao criar requisição.';
      setError(msg);
    } finally {
      setSaving(false);
    }
  }, [form, row, decisao, onCreated, onClose]);

  return (
    <div className="fixed inset-0 z-[9999] flex items-center justify-center bg-black/60" onClick={onClose}>
      <div
        className="w-full max-w-2xl bg-[var(--cpv2-surface-2)] rounded-xl shadow-2xl flex flex-col border border-[var(--cpv2-border)]"
        style={{ maxHeight: '92vh' }}
        onClick={e => e.stopPropagation()}
      >
        <div className="flex items-center justify-between px-5 py-3 rounded-t-xl"
          style={{ background: 'var(--gradient-success)' }}>
          <div>
            <div className="text-white font-bold text-sm">Abrir Requisição</div>
            <div className="text-white/50 text-xs font-mono mt-0.5">UC {row.UC} · ID {row.id}</div>
          </div>
          <button onClick={onClose} className="text-white/60 hover:text-white text-xl leading-none px-2">×</button>
        </div>

        <div className="flex-1 overflow-auto px-5 py-4 space-y-3">
          <div className="grid grid-cols-2 gap-3">
            <Field label="UC" value={form.uc} onChange={upd('uc')} />
            <Field label="Concessionária" value={form.concessionaria} onChange={upd('concessionaria')} />
            <Field label="Cliente / Razão Social" value={form.cliente} onChange={upd('cliente')} className="col-span-2"/>
            <Field label="Mês referência" value={form.mes_ref} onChange={upd('mes_ref')} />
            <Field label="Fichas confirmadas (vão para o comentário)" value={form.fichas} onChange={upd('fichas')} />

            {/* Dropdowns de tipo/subtipo de irregularidade — pré-selecionados
                via mapa FICHA_PARA_IRREGULARIDADE conforme a primeira ficha
                confirmada pela IA (F02→Consumo Elevado, F03→Faturado por média,
                etc). Usuário pode alterar antes de salvar. */}
            <div className="col-span-1">
              <div className="text-[11px] opacity-60 mb-1">TIPO DE IRREGULARIDADE</div>
              <select
                value={form.id_tipo_irregularidade}
                onChange={(e) => setForm({ ...form, id_tipo_irregularidade: e.target.value, id_subtipo_irregularidade: '' })}
                className="w-full px-3 py-2 rounded-md border border-[var(--cpv2-border)] bg-[var(--cpv2-surface-2)] text-sm"
              >
                <option value="">— selecione —</option>
                {tiposLista.map((t) => (
                  <option key={t.id_tipo ?? t.id} value={t.id_tipo ?? t.id}>
                    {t.nome ?? t.label ?? t.descricao}
                  </option>
                ))}
              </select>
            </div>
            <div className="col-span-1">
              <div className="text-[11px] opacity-60 mb-1">SUBTIPO DE IRREGULARIDADE</div>
              <select
                value={form.id_subtipo_irregularidade}
                onChange={upd('id_subtipo_irregularidade')}
                className="w-full px-3 py-2 rounded-md border border-[var(--cpv2-border)] bg-[var(--cpv2-surface-2)] text-sm"
                disabled={!form.id_tipo_irregularidade}
              >
                <option value="">— selecione —</option>
                {subtiposLista.map((s) => (
                  <option key={s.id_subtipo ?? s.id} value={s.id_subtipo ?? s.id}>
                    {s.nome ?? s.label ?? s.descricao}
                  </option>
                ))}
              </select>
            </div>

            <Field label="Valor estimado (R$)" value={form.valor_estimado} onChange={upd('valor_estimado')} className="col-span-2"/>
          </div>

          <div>
            <div className="text-[11px] opacity-60 mb-1 flex items-center justify-between">
              <span>DESCRIÇÃO / JUSTIFICATIVA</span>
              <span className="text-[10px] opacity-50">Pré-formatada com diagnóstico + evidências da IA — pode editar</span>
            </div>
            <textarea
              value={form.descricao}
              onChange={upd('descricao')}
              rows={14}
              className="w-full px-3 py-2 text-xs rounded border border-[var(--cpv2-border)] bg-[var(--cpv2-surface)] focus:outline-none focus:ring-1 focus:ring-[var(--success)] font-mono leading-relaxed"
              style={{ whiteSpace: 'pre-wrap' }}
            />
          </div>

          {error && <div className="text-sm text-[var(--danger)]">{error}</div>}
        </div>

        <div className="flex items-center justify-between gap-2 px-5 py-3 border-t border-[var(--cpv2-border)]">
          <button onClick={onClose}
            className="px-4 py-2 text-sm rounded-lg border border-[var(--cpv2-border)] hover:bg-[var(--cpv2-surface)]">
            Cancelar
          </button>
          <button onClick={handleSubmit} disabled={saving || !form.uc}
            className="px-4 py-2 text-sm rounded-lg text-white font-semibold disabled:opacity-50"
            style={{ backgroundColor: 'var(--success)' }}>
            {saving ? 'Criando...' : 'Criar Requisição'}
          </button>
        </div>
      </div>
    </div>
  );
}

export function Field({ label, value, onChange, className = '' }) {
  return (
    <div className={className}>
      <label className="block text-[10px] opacity-60 mb-1">{label.toUpperCase()}</label>
      <input value={value ?? ''} onChange={onChange}
        className="w-full px-3 py-2 text-sm rounded border border-[var(--cpv2-border)] bg-[var(--cpv2-surface)] focus:outline-none focus:ring-1 focus:ring-blue-500"
      />
    </div>
  );
}
