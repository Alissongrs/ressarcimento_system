// src/pages/Requisicoes.jsx
//
// Página de Requisições. Originalmente um wrapper de AdminPlanilha,
// agora componente standalone — Etapa 2e.
//
// O branch processos ainda está presente como dead code, mas nunca renderiza
// porque forceViewMode='requisicoes' está hardcoded. A poda final será feita
// em uma etapa futura sem risco.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { avisarErro, mostrarAviso, registrarFalha } from '../lib/avisarErro.js';
import 'react-quill/dist/quill.snow.css';
import { createPortal } from 'react-dom';
import { Activity } from 'lucide-react';
import { useLocation, useNavigate } from 'react-router-dom';
import { DndContext, PointerSensor, useSensor, useSensors } from '@dnd-kit/core';
import { getEtapas, getEtapaSubMap } from '../services/filtersService';
import { atualizarRequisicaoCompleta, buscarFaturasPorUnidadeMeses, comentarProcesso, getAllRequisicoes, getHistoricoById, getRequisicaoById, movimentarProcesso } from '../services/requisicaoService';
import { movimentar as movimentarV2 } from '../services/processoV2Service.js';
import api from '../services/apiClient';
import { linkMailToProcess, sendMailMessage } from '../services/mailService';
import { deleteHistorico } from '../services/adminPlanilhaService';
import { getProcessoScore } from '../services/mlService';
import { scoreQueue } from '../services/requestQueueService';
import { getSubtiposIrregularidade, getTiposIrregularidade } from '../services/irregularidadeService';
import { confirmAction } from '../utils/confirm.js';
import { useAuth } from '../context/AuthContext.jsx';
import { DEFAULT_CANAIS } from './requisicoes/constantes.js';
import { norm, normalizeReqStatusValue, pickFirst, unwrapDbValue } from './requisicoes/util.js';
import { ReqDraggableCard, ReqDroppableColumn, RequisicaoCard } from './requisicoes/RequisicaoCard.jsx';
import { formatPeriodosIrregularidade, getAuthToken, groupHistoryByStage, splitHistoryItems } from './requisicoes/processoHelpers.js';
import { ReqEmailModal } from './requisicoes/ReqEmailModal.jsx';
import MoverRequisicaoModal from './requisicoes/MoverRequisicaoModal.jsx';
import NovaRequisicaoModal from './requisicoes/NovaRequisicaoModal.jsx';
import RequisicaoDrawer from './requisicoes/RequisicaoDrawer.jsx';
import EditarDadosModal from './requisicoes/EditarDadosModal.jsx';
import EscreverEmailModal from './requisicoes/EscreverEmailModal.jsx';

// =======================
// MAIN COMPONENT
// =======================
export default function Requisicoes() {
  const location = useLocation();
  const navigate = useNavigate();
  const openedFromQueryRef = useRef(false);
  const { user } = useAuth();
  const isAdmin = String(user?.tipo_conta || '').toLowerCase() === 'admin';

  const [scoreData, setScoreData] = useState({});

  // Requisições (painel lateral)
  const [reqItems, setReqItems] = useState([]);
  const [reqColumns, setReqColumns] = useState({
    'Nova Requisição': [],
    'Em Análise': [],
    Aprovado: [],
    Rejeitado: [],
  });
  const [reqLoading, setReqLoading] = useState(false);
  // ?q= na URL (atalho de busca) já entra filtrando a lista
  const [reqQuery, setReqQuery] = useState(() => (new URLSearchParams(location.search).get('q') || '').trim());
  const [reqDrawerOpen, setReqDrawerOpen] = useState(false);
  const [reqNovaModalOpen, setReqNovaModalOpen] = useState(false);
  const [reqEmailModalOpen, setReqEmailModalOpen] = useState(false);
  const reqNovaLockRef = useRef(false);
  const [selectedReqId, setSelectedReqId] = useState(null);
  const [reqDetails, setReqDetails] = useState(null);
  const [reqCounts, setReqCounts] = useState({ anexos: 0, faturas: 0, periodo: '' });
  const [reqComentario, setReqComentario] = useState('');
  const [reqCanais, setReqCanais] = useState(DEFAULT_CANAIS);
  const [reqSaving, setReqSaving] = useState(false);
  const [reqAnexoUploading, setReqAnexoUploading] = useState(false);
  const reqAnexoInputRef = useRef(null);
  const [reqAnexosOpen, setReqAnexosOpen] = useState(false);
  const [reqAnexosList, setReqAnexosList] = useState([]);
  const [reqEmail, setReqEmail] = useState({
    to: '',
    cc: '',
    subject: '',
    body: '',
    attachments: [],
  });
  const [reqEmailOpen, setReqEmailOpen] = useState(false);
  const [reqEmailMinimized, setReqEmailMinimized] = useState(false);
  const [reqEmailPos, setReqEmailPos] = useState({ x: 0, y: 0 });
  const reqEmailDragRef = useRef({ dragging: false, startX: 0, startY: 0, baseX: 0, baseY: 0 });
  const [reqInfoEditOpen, setReqInfoEditOpen] = useState(false);
  const [reqInfoDraft, setReqInfoDraft] = useState({
    cliente: '',
    uc: '',
    concessionaria: '',
    valor_estimado: '',
    link_fatura: '',
    descricao_irregularidade: '',
    periodos_irregularidade: '',
    endereco_completo: '',
    id_tipo_irregularidade: '',
    id_subtipo_irregularidade: '',
  });
  const [reqTiposIrregularidade, setReqTiposIrregularidade] = useState([]);
  const [reqSubtiposIrregularidade, setReqSubtiposIrregularidade] = useState([]);
  const reqTiposCacheRef = useRef(null);
  const reqSubtiposCacheRef = useRef(new Map());
  const [reqHistorico, setReqHistorico] = useState([]);
  const [reqHistoricoOpen, setReqHistoricoOpen] = useState(false);
  const [reqHistoricoLoading, setReqHistoricoLoading] = useState(false);
  const [reqFaturas, setReqFaturas] = useState([]);
  const [reqMoveOpen, setReqMoveOpen] = useState(false);
  const [reqMoveTarget, setReqMoveTarget] = useState({ id: null, destino: '' });
  const [reqMoveComment, setReqMoveComment] = useState('');
  const [reqDestinoStatus, setReqDestinoStatus] = useState('Aprovado');
  const [reqDestinoEtapa, setReqDestinoEtapa] = useState('');
  const [reqDestinoSub, setReqDestinoSub] = useState('');
  const [reqDestinoColuna, setReqDestinoColuna] = useState('');
  const [reqPreencherDeferimento, setReqPreencherDeferimento] = useState(false);
  const [reqDefData, setReqDefData] = useState('');
  const [reqDefSimples, setReqDefSimples] = useState('');
  const [reqDefDobro, setReqDefDobro] = useState('');
  const [reqDefDataDobro, setReqDefDataDobro] = useState('');
  const [reqEtapas, setReqEtapas] = useState([]);
  const reqStatusLabel = normalizeReqStatusValue(reqDetails?.status || reqDetails?.Status || 'Nova Requisição');
  const isNovaRequisicao = norm(reqStatusLabel).includes('nova requisicao') || norm(reqStatusLabel).includes('pendente');
  // Pré-decisão = requisição ainda em triagem (Nova Requisição OU Em Análise): mostra
  // Comentário + Aprovar/Rejeitar. A tratativa com a distribuidora (Registrar comentário/
  // Enviar e-mail) só aparece DEPOIS de Aprovado (fluxo 2 passos). Água movida p/ "Em Análise"
  // (aguardando doc técnica de vazamento + foto do hidrômetro) precisa manter Aprovar/Rejeitar.
  const isPreDecisao = isNovaRequisicao || reqStatusLabel === 'Em Análise';

  const notifyNetworkChange = useCallback((err) => {
    const msg = String(err?.message || err || '');
    const code = String(err?.code || '');
    if (
      msg.includes('ERR_NETWORK_CHANGED') ||
      msg.includes('Network Error') ||
      msg.includes('ERR_NETWORK') ||
      msg.includes('ERR_CONNECTION_REFUSED') ||
      code.includes('ERR_NETWORK')
    ) {
      mostrarAviso({ type: 'warning', text: 'Conexão alterada. Recarregue a página se houver erro.' });
    }
  }, []);

  // Carrega score de progressão para um processo (via fila)
  const fetchScoreForRow = useCallback((pid) => {
    setScoreData((prev) => {
      if (prev[pid] !== undefined) return prev; // já carregado ou carregando — sem re-render
      // Evita crescimento ilimitado: mantém no máximo 300 entradas (FIFO)
      const entries = Object.entries(prev);
      const trimmed = entries.length >= 300
        ? Object.fromEntries(entries.slice(entries.length - 299))
        : prev;
      scoreQueue.add(`score_${pid}`, async () => {
        try {
          const data = await getProcessoScore(pid);
          setScoreData((p) => ({ ...p, [pid]: data }));
        } catch (err) {
          console.warn('[Score] Erro ao buscar score:', err);
          setScoreData((p) => ({ ...p, [pid]: { erro: 'Indisponível' } }));
        }
      });
      return { ...trimmed, [pid]: null }; // null = carregando
    });
  }, []);

  const [etapaSubMap, setEtapaSubMap] = useState({});

  const [alertModal, setAlertModal] = useState({ open: false, mensagem: '', processoId: null });

  // Etapas/Sub-etapas
  useEffect(() => {
    let mounted = true;
    (async () => {
      try {
        const etapas = await getEtapas();
        const subMap = await getEtapaSubMap();
        if (!mounted) return;
        setReqEtapas(Array.isArray(etapas) ? etapas : []);
        setEtapaSubMap(subMap || {});
      } catch (err) {
        console.warn('Falha ao carregar etapas/sub-etapas:', err?.message || err);
      }
    })();
    return () => {
      mounted = false;
    };
  }, []);

  // Alertas ao vivo
  useEffect(() => {
    if (typeof window === 'undefined') return undefined;
    const token = getAuthToken();
    if (!token) return undefined;

    const withToken = (path) =>
      `${path}${path.includes('?') ? '&' : '?'}token=${encodeURIComponent(token)}`;

    const alertsSource = new EventSource(withToken('/api/v1/alertas/stream'));

    const handleAlert = (event) => {
      try {
        const data = JSON.parse(event?.data || '{}');
        if (data?.type !== 'alerta_novo') return;
        const msg = data?.payload?.mensagem || '';
        if (!msg) return;
        setAlertModal({
          open: true,
          mensagem: msg,
          processoId: data?.payload?.processo_id ?? null,
        });
      } catch {}
    };

    alertsSource.addEventListener('alerta', handleAlert);

    return () => {
      alertsSource.removeEventListener('alerta', handleAlert);
      alertsSource.close();
    };
  }, []);

  const queryReqId = useMemo(() => {
    const params = new URLSearchParams(location.search || '');
    const raw = params.get('req');
    const n = Number(raw);
    return Number.isFinite(n) && n > 0 ? n : null;
  }, [location.search]);

  const loadRequisicoes = useCallback(async (signal) => {
    setReqLoading(true);

    try {
      const rows = await getAllRequisicoes();
      if (signal?.aborted) return;
      const safeRows = Array.isArray(rows) ? rows : [];
      setReqItems(safeRows);

      const cols = {
        'Nova Requisição': [],
        'Em Análise': [],
        Aprovado: [],
        Rejeitado: [],
      };

      safeRows.forEach((req) => {
        const k = norm(normalizeReqStatusValue(req?.status || 'Nova Requisição'));

        // Fluxo 2 passos (07/2026): aprovar só muda id_status=3; o processo nasce
        // num passo separado ("Criar processo"). Requisições Aprovadas continuam
        // aparecendo na coluna Aprovado até serem promovidas a processo.
        if (k.includes('nova requisicao') || k.includes('pendente')) cols['Nova Requisição'].push(req);
        else if (k.includes('analise')) cols['Em Análise'].push(req);
        else if (k.includes('aprov')) {
          // Aprovado só mostra requisições APROVADAS que AINDA NÃO viraram processo.
          // Sinal confiável = não existir linha em FT_PROCESSOS (etapa vazia no join).
          // (triagem/processo_criado não são confiáveis no dado atual.)
          const jaTemProcesso = !!String(req?.etapa || '').trim();
          if (!jaTemProcesso) cols.Aprovado.push(req);
        }
        else if (k.includes('rejeit')) cols.Rejeitado.push(req);
        else cols['Nova Requisição'].push(req);
      });

      setReqColumns(cols);
    } catch (err) {
      console.warn('Falha ao carregar requisi\u00E7\u00F5es:', err?.message || err);
      setReqItems([]);
      setReqColumns({
        'Nova Requisição': [],
        'Em Análise': [],
        Aprovado: [],
        Rejeitado: [],
      });
    } finally {
      setReqLoading(false);
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    loadRequisicoes(controller.signal);
    return () => controller.abort();
  }, [loadRequisicoes]);

  const reqCountsByCol = useMemo(() => {
    const out = { pendente: 0, em_analise: 0, aprovado: 0, rejeitado: 0 };
    try {
      Object.entries(reqColumns || {}).forEach(([k, arr]) => {
        const nk = norm(k);
        if (nk.includes('nova requisicao')) out.pendente = (arr || []).length;
        else if (nk.includes('analise')) out.em_analise = (arr || []).length;
        else if (nk.includes('aprov')) out.aprovado = (arr || []).length;
        else if (nk.includes('rejeit')) out.rejeitado = (arr || []).length;
      });
    } catch {}
    return out;
  }, [reqColumns]);

  const reqTotalByCols =
    reqCountsByCol.pendente + reqCountsByCol.em_analise + reqCountsByCol.aprovado + reqCountsByCol.rejeitado;

  const reqFilteredColumns = useMemo(() => {
    const base =
      reqColumns || {
        'Nova Requisição': [],
        'Em Análise': [],
        Aprovado: [],
        Rejeitado: [],
      };

    const needle = norm(reqQuery);
    if (!needle) return base;

    const matcher = (r) => {
      const id = r?.id || r?.id_requisicao || r?.ID || '';
      const uc = unwrapDbValue(r?.uc) || '';
      const cliente = unwrapDbValue(r?.cliente) || '';
      const conc = unwrapDbValue(r?.concessionaria) || '';
      const texto = `${id} ${uc} ${cliente} ${conc}`.toLowerCase();
      return texto.includes(needle);
    };

    const out = {};
    Object.entries(base).forEach(([col, arr]) => {
      out[col] = (arr || []).filter(matcher);
    });
    return out;
  }, [reqColumns, reqQuery]);

  const reqFilteredCount = useMemo(() => {
    try {
      return Object.values(reqFilteredColumns || {}).reduce((acc, arr) => acc + (arr || []).length, 0);
    } catch {
      return 0;
    }
  }, [reqFilteredColumns]);

  const closeReqDrawer = useCallback(() => {
    setReqDrawerOpen(false);
    setReqNovaModalOpen(false);
    reqNovaLockRef.current = false;
    setSelectedReqId(null);
    setReqDetails(null);
    setReqCounts({ anexos: 0, faturas: 0, periodo: '' });
    setReqFaturas([]);
    setReqComentario('');
    setReqCanais(DEFAULT_CANAIS);
    setReqEmail({ to: '', subject: '', body: '', attachments: [] });
    setReqEmailOpen(false);
    setReqEmailMinimized(false);
    setReqInfoEditOpen(false);
    setReqTiposIrregularidade([]);
    setReqSubtiposIrregularidade([]);
    setReqHistorico([]);
    setReqHistoricoOpen(false);
    setReqHistoricoLoading(false);
  }, []);

  useEffect(() => {
    if (!reqInfoEditOpen && !reqNovaModalOpen) return;
    let active = true;
    (async () => {
      try {
        if (reqTiposCacheRef.current) {
          setReqTiposIrregularidade(reqTiposCacheRef.current);
          return;
        }
        const tipos = await getTiposIrregularidade();
        if (!active) return;
        const list = Array.isArray(tipos) ? tipos : [];
        reqTiposCacheRef.current = list;
        setReqTiposIrregularidade(list);
      } catch {
        if (!active) return;
        setReqTiposIrregularidade([]);
      }
    })();
    return () => {
      active = false;
    };
  }, [reqInfoEditOpen, reqNovaModalOpen]);

  useEffect(() => {
    if (!reqInfoEditOpen && !reqNovaModalOpen) return;
    const tipoId = reqInfoDraft.id_tipo_irregularidade;
    if (!tipoId) {
      setReqSubtiposIrregularidade([]);
      return;
    }
    let active = true;
    (async () => {
      try {
        const cached = reqSubtiposCacheRef.current.get(tipoId);
        if (cached) {
          setReqSubtiposIrregularidade(cached);
          return;
        }
        const subs = await getSubtiposIrregularidade(tipoId);
        if (!active) return;
        const list = Array.isArray(subs) ? subs : [];
        reqSubtiposCacheRef.current.set(tipoId, list);
        setReqSubtiposIrregularidade(list);
      } catch {
        if (!active) return;
        setReqSubtiposIrregularidade([]);
      }
    })();
    return () => {
      active = false;
    };
  }, [reqInfoEditOpen, reqNovaModalOpen, reqInfoDraft.id_tipo_irregularidade]);

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const tipos = await getTiposIrregularidade();
        if (!active) return;
        const list = Array.isArray(tipos) ? tipos : [];
        reqTiposCacheRef.current = list;
        setReqTiposIrregularidade(list);
      } catch (e) { avisarErro('Não consegui carregar os tipos de irregularidade.', e); }
    })();
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (reqNovaModalOpen) {
      setReqDrawerOpen(false);
    }
  }, [reqNovaModalOpen]);

  const isReqNovaStatus = useCallback((reqObj) => {
    const raw = normalizeReqStatusValue(reqObj?.status || reqObj?.Status || 'Nova Requisição');
    const n = norm(raw);
    return n.includes('nova requisicao') || n.includes('pendente');
  }, []);

  const openReqDrawer = useCallback(async (req) => {
    const id = req?.id || req?.id_requisicao || req?.ID || req?.Id;
    if (!id) return;
    const isNova = isReqNovaStatus(req);
    reqNovaLockRef.current = isNova;
    setSelectedReqId(Number(id));
    setReqDrawerOpen(!isNova);
    setReqNovaModalOpen(isNova);
    setReqDetails(req);
    setReqHistoricoOpen(false);
    setReqHistoricoLoading(true);
    // carrega histórico em paralelo para não travar o modal
    (async () => {
      try {
        const hist = await getHistoricoById(id);
        setReqHistorico(Array.isArray(hist) ? hist : []);
      } catch {
        setReqHistorico([]);
      } finally {
        setReqHistoricoLoading(false);
      }
    })();
    try {
      const [det, anexosResp, faturasResp] = await Promise.all([
        getRequisicaoById(id),
        api.get(`/requisicoes/${id}/anexos`),
        api.get(`/requisicoes/${id}/faturas`),
      ]);
      const anexosCount = Array.isArray(anexosResp?.data) ? anexosResp.data.length : 0;
      const faturasList =
        Array.isArray(faturasResp?.data?.faturas) ? faturasResp.data.faturas : [];
      setReqFaturas(faturasList);
      const mergedReq = { ...(req || {}), ...(det || {}) };
      if (reqNovaLockRef.current) {
        setReqDrawerOpen(false);
        setReqNovaModalOpen(true);
      } else {
        const isNovaDet = isReqNovaStatus(mergedReq);
        setReqDrawerOpen(!isNovaDet);
        setReqNovaModalOpen(isNovaDet);
      }
      setReqDetails(mergedReq);
      setReqInfoDraft((prev) => ({
        ...prev,
        id_tipo_irregularidade: pickFirst(
          mergedReq,
          ['id_tipo_irregularidade', 'idTipoIrregularidade', 'id_tipo', 'tipo_id'],
          prev?.id_tipo_irregularidade || '',
        ),
        id_subtipo_irregularidade: pickFirst(
          mergedReq,
          ['id_subtipo_irregularidade', 'idSubtipoIrregularidade', 'id_subtipo', 'subtipo_id'],
          prev?.id_subtipo_irregularidade || '',
        ),
      }));
      // período rápido (sem bloquear UI)
      let periodoLabel = '';
      try {
        const raw = det?.periodos_irregularidade || det?.PeriodosIrregularidade || '';
        if (raw) {
          const arr = typeof raw === 'string' ? JSON.parse(raw) : raw;
          const refs = Array.isArray(arr)
            ? arr
                .map((p) => {
                  const y = String(p?.ano ?? p?.Ano ?? '').trim();
                  const m = String(p?.mes ?? p?.Mes ?? '').trim();
                  if (!y || !m) return null;
                  return `${y}-${String(m).padStart(2, '0')}`;
                })
                .filter(Boolean)
            : [];
          const sorted = [...refs].sort();
          if (sorted.length) periodoLabel = `${sorted[0]} a ${sorted[sorted.length - 1]}`;
        }
      } catch {}
      setReqCounts({
        anexos: anexosCount,
        faturas: faturasList.length,
        periodo: periodoLabel,
      });

      // busca detalhada de faturas em background
      (async () => {
        try {
          const uc = det?.uc || det?.UC || '';
          let arr = [];
          const raw = det?.periodos_irregularidade || det?.PeriodosIrregularidade || '';
          if (raw) arr = typeof raw === 'string' ? JSON.parse(raw) : raw;
          const refs = Array.isArray(arr)
            ? arr
                .map((p) => {
                  const y = String(p?.ano ?? p?.Ano ?? '').trim();
                  const m = String(p?.mes ?? p?.Mes ?? '').trim();
                  if (!y || !m) return null;
                  return `${y}-${String(m).padStart(2, '0')}`;
                })
                .filter(Boolean)
            : [];
          if (uc && refs.length) {
            const dados = await buscarFaturasPorUnidadeMeses(uc, refs);
            const links =
              (Array.isArray(dados?.links_faturas_detalhes) && dados.links_faturas_detalhes) ||
              (Array.isArray(dados?.links_faturas) && dados.links_faturas) ||
              [];
            if (links.length) {
              const list = links.map((link, idx) => ({ link, mes_ref: refs[idx] || '' }));
              setReqFaturas(list);
            }
            const count = Array.isArray(dados?.faturas)
              ? dados.faturas.length
              : Array.isArray(dados?.links_faturas_detalhes)
              ? dados.links_faturas_detalhes.length
              : Array.isArray(dados?.links_faturas)
              ? dados.links_faturas.length
              : 0;
            setReqCounts((prev) => ({ ...prev, faturas: count }));
          }
        } catch (e) { avisarErro('Não consegui buscar as faturas desta requisição.', e); }
      })();
    } catch (err) {
      console.warn('Falha ao carregar detalhes da requisição:', err?.message || err);
      setReqFaturas([]);
    }
  }, [isReqNovaStatus]);

  useEffect(() => {
    if (!queryReqId || openedFromQueryRef.current || !reqItems.length) return; // espera a lista chegar
    const row = (reqItems || []).find(
      (r) => Number(r.id || r.id_requisicao || r.ID || r.Id) === queryReqId,
    );
    if (row) openReqDrawer(row);
    openedFromQueryRef.current = true;
  }, [queryReqId, reqItems, openReqDrawer]);

  const reqSensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 10 } }),
  );

  const reqColToEtapa = useMemo(
    () => ({
      Ativos: 'Distribuidora',
      Deferidos: 'Distribuidora',
      'Fluxo de Ressarcimento': 'Enviado ao Financeiro',
      Faturamento: 'Ressarcimento',
      'Concluídos': 'Concluído',
      Indeferidos: 'Indeferido',
    }),
    [],
  );

  const handleUpdateRequisicao = useCallback(
    async (reqOrId, newStatus, comentario, extra = {}) => {
      const statusValue = normalizeReqStatusValue(newStatus);
      const isApproved = norm(statusValue).includes('aprov');
      const req = reqOrId && typeof reqOrId === 'object' ? reqOrId : null;
      const id = req?.id ?? reqOrId;
      let processoId =
        extra?.processoId ??
        req?.processo_id ??
        req?.id_processo ??
        req?.processoId ??
        req?.ProcessoID ??
        null;
      let found = null;
      if (!processoId) {
        const all = Object.values(reqColumns || {}).flat();
        found = all.find((r) => String(r?.id) === String(id)) || null;
        processoId =
          found?.processo_id ??
          found?.id_processo ??
          found?.processoId ??
          found?.ProcessoID ??
          processoId;
      }
      const reqRef = req || found || {};
      const tipoId = pickFirst(reqRef, ['id_tipo_irregularidade', 'idTipoIrregularidade', 'id_tipo', 'tipo_id'], '');
      const subtipoId = pickFirst(reqRef, ['id_subtipo_irregularidade', 'idSubtipoIrregularidade', 'id_subtipo', 'subtipo_id'], '');
      if (isApproved && !(extra?.etapa || extra?.sub_etapa)) {
        extra = {
          ...(extra || {}),
          etapa: 'Distribuidora',
          sub_etapa: 'Primeira reclamação da etapa - Em elaboração',
        };
      }
      const formData = new FormData();
      formData.append('status', statusValue);
      formData.append('comentario', comentario || '');
      if (isApproved) {
        if (extra?.etapa) formData.append('etapa', extra.etapa);
        if (extra?.sub_etapa) formData.append('sub_etapa', extra.sub_etapa);
        formData.append('triagem', '1');
        formData.append('processo_criado', '1');
        if (tipoId) formData.append('id_tipo_irregularidade', tipoId);
        if (subtipoId) formData.append('id_subtipo_irregularidade', subtipoId);
      }
      if (!(await confirmAction(`Deseja atualizar a requisição #${id}?`))) return;
      try {
        await atualizarRequisicaoCompleta(id, formData);
        if (isApproved && (extra?.etapa || extra?.sub_etapa) && processoId) {
          setTimeout(async () => {
            try {
              const fd = new FormData();
              if (extra?.etapa) fd.append('etapa_atual', extra.etapa);
              if (extra?.sub_etapa) fd.append('sub_etapa', extra.sub_etapa);
              fd.append('comentario', comentario || 'Destino definido na aprovação');
              if (extra?.deferimento) {
                fd.append('deferimento', JSON.stringify(extra.deferimento));
              }
              await movimentarProcesso(processoId, fd);
            } catch (e) {
              avisarErro(`Requisição #${id} aprovada, mas o processo NÃO foi movido para a etapa escolhida. Mova pelo Controle de Processos.`, e);
            }
          }, 300);
        }
        await loadRequisicoes();
        mostrarAviso({ type: 'success', text: `Requisição #${id} movida para "${statusValue}"` });
        closeReqDrawer();
      } catch (err) {
        mostrarAviso({ type: 'error', text: 'Falha ao atualizar o status da requisição.' });
        console.error('Erro ao atualizar requisição:', err);
      }
    },
    [reqColumns, loadRequisicoes, closeReqDrawer],
  );

  const handleReqDragEnd = useCallback(
    (event) => {
      if (!isAdmin) return;
      const { active, over } = event || {};
      if (!active || !over) return;
      const reqId = active.id;
      const destino = over.id;
      const allowed = Object.keys(reqColumns || {});
      if (!allowed.includes(destino)) return;
      setReqMoveTarget({ id: reqId, destino });
      setReqMoveComment('');
      setReqDestinoStatus(destino);
      if (destino === 'Aprovado') {
        setReqDestinoEtapa('Distribuidora');
        setReqDestinoSub('Primeira reclamação da etapa - Em elaboração');
      }
      setReqMoveOpen(true);
    },
    [isAdmin, reqColumns],
  );

  const toggleReqCanal = useCallback((key) => {
    setReqCanais((prev) => ({
      ...prev,
      [key]: !prev[key],
    }));
  }, []);

  const handleReqComment = useCallback(async () => {
    if (!selectedReqId) return;
    const comentario = String(reqComentario || '').trim();
    if (!comentario) {
      mostrarAviso({ type: 'warning', text: 'Informe um comentário.' });
      return;
    }
    const canais = Object.entries(reqCanais || {})
      .filter(([, v]) => v)
      .map(([k]) => k);
    setReqSaving(true);
    try {
      await comentarProcesso(selectedReqId, { comentario, canais });
      setReqComentario('');
      mostrarAviso({ type: 'success', text: 'Comentário registrado.' });
      try {
        const hist = await getHistoricoById(selectedReqId);
        setReqHistorico(Array.isArray(hist) ? hist : []);
      } catch (e) { avisarErro('Comentário salvo, mas não consegui atualizar o histórico na tela.', e); }
    } catch (err) {
      mostrarAviso({ type: 'error',
        text: err?.response?.data?.error || err?.message || 'Falha ao comentar.',
      });
      notifyNetworkChange(err);
    } finally {
      setReqSaving(false);
    }
  }, [selectedReqId, reqComentario, reqCanais, notifyNetworkChange]);

  const handleReqAnexar = useCallback(
    async (file) => {
      if (!selectedReqId || !file) return;
      setReqAnexoUploading(true);
      try {
        const fd = new FormData();
        fd.append('anexos', file);
        await api.post(`/requisicoes/${selectedReqId}/anexos`, fd);
        mostrarAviso({ type: 'success', text: 'Anexo enviado.' });
        try {
          const anexosResp = await api.get(`/requisicoes/${selectedReqId}/anexos`);
          const anexosCount = Array.isArray(anexosResp?.data) ? anexosResp.data.length : 0;
          setReqCounts((prev) => ({ ...(prev || {}), anexos: anexosCount }));
        } catch (e) { registrarFalha('requisição: contagem de anexos', e); }
      } catch (err) {
        mostrarAviso({ type: 'error',
          text: err?.response?.data?.error || err?.message || 'Falha ao anexar.',
        });
        notifyNetworkChange(err);
      } finally {
        setReqAnexoUploading(false);
      }
    },
    [selectedReqId, notifyNetworkChange],
  );

  const handleRejectRequisicao = useCallback(
    async (req) => {
      const id = req?.id ?? req?.id_requisicao ?? req?.ID ?? '';
      if (!id) return;
      await handleUpdateRequisicao(req, 'Rejeitado', 'Requisição rejeitada no card');
    },
    [handleUpdateRequisicao],
  );

  const openReqAnexos = useCallback(async () => {
    if (!selectedReqId) return;
    setReqAnexosOpen(true);
    try {
      const anexosResp = await api.get(`/requisicoes/${selectedReqId}/anexos`);
      const list = Array.isArray(anexosResp?.data) ? anexosResp.data : [];
      setReqAnexosList(list);
    } catch (err) {
      setReqAnexosList([]);
      mostrarAviso({ type: 'error',
        text: err?.message || 'Falha ao carregar anexos.',
      });
      notifyNetworkChange(err);
    }
  }, [selectedReqId, notifyNetworkChange]);

  const handleReqSendEmail = useCallback(async () => {
    const id = selectedReqId;
    if (!id) return;
    const to = String(reqEmail.to || '').trim();
    const cc = String(reqEmail.cc || '').trim();
    const subject = String(reqEmail.subject || '').trim();
    const body = String(reqEmail.body || '').trim();
    const signatureHtml =
      '<br/><br/><img src="/assinatura_complaint.png" alt="assinatura" style="max-width:260px;height:auto;" />';
    const bodyWithSignature = body.includes('assinatura_complaint.png')
      ? body
      : `${body || ''}${signatureHtml}`;
    if (!to) {
      mostrarAviso({ type: 'warning', text: 'Informe o destinatário.' });
      return;
    }
    if (!subject) {
      mostrarAviso({ type: 'warning', text: 'Informe o assunto.' });
      return;
    }
    setReqSaving(true);
    try {
      const fd = new FormData();
      fd.append('to', to);
      fd.append('subject', subject);
      if (cc) fd.append('cc', cc);
      fd.append('body', bodyWithSignature || ' ');
      fd.append('body_type', 'HTML');
      (reqEmail.attachments || []).forEach((f) => fd.append('attachments', f));
      const resp = await sendMailMessage(fd);
      const data = resp?.data || resp || {};
      const messageId = data?.message_id || data?.messageId || data?.id || '';
      if (messageId) {
        await linkMailToProcess(messageId, {
          processoId: Number(id),
          attachBodyPdf: true,
          attachAttachments: true,
          moveToLinkedFolderId: '',
          note: 'E-mail enviado via Triagem de Requisição',
        });
      }
      setReqEmail((prev) => ({
        ...prev,
        to: '',
        cc: '',
        subject: '',
        body: '',
        attachments: [],
      }));
      mostrarAviso({ type: 'success',
        text: messageId
          ? 'E-mail enviado e vinculado ao processo.'
          : 'E-mail enviado.',
      });
    } catch (err) {
      mostrarAviso({ type: 'error',
        text:
          err?.response?.data?.error ||
          err?.response?.data?.detail ||
          err?.message ||
          'Falha ao enviar e-mail.',
      });
      notifyNetworkChange(err);
    } finally {
      setReqSaving(false);
    }
  }, [selectedReqId, reqEmail, notifyNetworkChange]);

  // Cria processo a partir da requisição: aplica destino canônico no v2
  // → Instância: Distribuidora (id=1) · Etapa: Reclamação (id=1) · Status: Aguardando retorno (id=3)
  const handleReqCriarProcesso = useCallback(async () => {
    if (!selectedReqId) return;
    if (
      !window.confirm(
        'Deseja tornar esta requisição um processo? Destino: Distribuidora · Reclamação · Aguardando retorno.',
      )
    ) {
      return;
    }
    setReqSaving(true);
    try {
      await movimentarV2(selectedReqId, {
        etapa_id: 1,        // Reclama\u00E7\u00E3o
        instancia_id: 1,    // Distribuidora
        status_id: 3,       // Aguardando retorno
        aprovacao_id: null,
        comentario: 'Processo criado a partir da triagem de Requisi\u00E7\u00F5es.',
      });
      try {
        await atualizarRequisicaoCompleta(selectedReqId, { processo_criado: 1, triagem: 0 });
      } catch (e) { avisarErro(`Processo criado, mas a requisição #${selectedReqId} não saiu da triagem.`, e); }
      await loadRequisicoes();
      mostrarAviso({ type: 'success', text: 'Processo criado.' });
      closeReqDrawer();
    } catch (err) {
      mostrarAviso({ type: 'error',
        text: err?.response?.data?.error || err?.message || 'Falha ao criar processo.',
      });
      notifyNetworkChange(err);
    } finally {
      setReqSaving(false);
    }
  }, [selectedReqId, notifyNetworkChange, loadRequisicoes, closeReqDrawer]);

  const handleReqDeleteHistorico = useCallback(
    async (histId) => {
      if (!histId || !(await confirmAction('Excluir item do histórico?'))) return;
      setReqSaving(true);
      try {
        await deleteHistorico(histId);
        const hist = await getHistoricoById(selectedReqId);
        setReqHistorico(Array.isArray(hist) ? hist : []);
        mostrarAviso({ type: 'success', text: 'Histórico removido.' });
      } catch (err) {
        mostrarAviso({ type: 'error',
          text: err?.message || 'Falha ao remover histórico.',
        });
        notifyNetworkChange(err);
      } finally {
        setReqSaving(false);
      }
    },
    [selectedReqId, notifyNetworkChange],
  );

  const openReqInfoEdit = useCallback(() => {
    const info = reqDetails || {};
    setReqInfoDraft({
      cliente: pickFirst(info, ['cliente', 'Cliente'], ''),
      uc: pickFirst(info, ['uc', 'UC', 'Uc'], ''),
      concessionaria: pickFirst(info, ['concessionaria', 'Concessionaria'], ''),
      valor_estimado: String(pickFirst(info, ['ressarcimento_estimado', 'valor_estimado'], '') || ''),
      link_fatura: pickFirst(info, ['link_fatura', 'linkFatura', 'link'], ''),
      descricao_irregularidade: pickFirst(info, ['descricao_irregularidade', 'descricaoIrregularidade'], ''),
      periodos_irregularidade: pickFirst(info, ['periodos_irregularidade', 'periodosIrregularidade'], ''),
      endereco_completo: pickFirst(info, ['endereco_completo', 'enderecoCompleto'], ''),
      id_tipo_irregularidade: pickFirst(
        info,
        ['id_tipo_irregularidade', 'idTipoIrregularidade', 'id_tipo', 'tipo_id'],
        '',
      ),
      id_subtipo_irregularidade: pickFirst(
        info,
        ['id_subtipo_irregularidade', 'idSubtipoIrregularidade', 'id_subtipo', 'subtipo_id'],
        '',
      ),
    });
    setReqInfoEditOpen(true);
  }, [reqDetails]);

  // Abre o modal de edição diretamente a partir de uma linha da tabela ou drawer.
  // Mescla row.header + dados assíncronos (snapshotHeaderData / requisicaoHeaderData)
  // para garantir que os campos apareçam preenchidos mesmo quando o drawer já está aberto.

  const saveReqInfoEdit = useCallback(async () => {
    if (!selectedReqId) return;
    setReqSaving(true);
    try {
      const payload = {
        cliente: reqInfoDraft.cliente ?? '',
        uc: reqInfoDraft.uc ?? '',
        concessionaria: reqInfoDraft.concessionaria ?? '',
        ressarcimento_estimado: reqInfoDraft.valor_estimado ?? '',
        link_fatura: reqInfoDraft.link_fatura ?? '',
        descricao_irregularidade: reqInfoDraft.descricao_irregularidade ?? '',
        endereco_completo: reqInfoDraft.endereco_completo ?? '',
        id_tipo_irregularidade: reqInfoDraft.id_tipo_irregularidade || null,
        id_subtipo_irregularidade: reqInfoDraft.id_subtipo_irregularidade || null,
      };
      const rawPeriodo = (reqInfoDraft.periodos_irregularidade ?? '').trim();
      if (rawPeriodo) {
        payload.periodos_irregularidade = rawPeriodo;
      }
      await atualizarRequisicaoCompleta(selectedReqId, payload);
      const det = await getRequisicaoById(selectedReqId);
      setReqDetails(det || reqDetails);
      await loadRequisicoes();
      setReqInfoEditOpen(false);
      mostrarAviso({ type: 'success', text: 'Informações atualizadas.' });
    } catch (err) {
      mostrarAviso({ type: 'error',
        text: err?.response?.data?.error || err?.message || 'Falha ao atualizar informações.',
      });
      notifyNetworkChange(err);
    } finally {
      setReqSaving(false);
    }
  }, [selectedReqId, reqInfoDraft, reqDetails, loadRequisicoes, notifyNetworkChange]);

  const saveReqClassificacao = useCallback(async (tipoArg, subtipoArg) => {
    if (!selectedReqId) return;
    const tipoId = tipoArg !== undefined ? tipoArg : reqInfoDraft.id_tipo_irregularidade;
    const subtipoId = subtipoArg !== undefined ? subtipoArg : reqInfoDraft.id_subtipo_irregularidade;
    setReqSaving(true);
    try {
      await atualizarRequisicaoCompleta(selectedReqId, {
        id_tipo_irregularidade: tipoId || null,
        id_subtipo_irregularidade: subtipoId || null,
      });
      const det = await getRequisicaoById(selectedReqId);
      setReqDetails(det || reqDetails);
      await loadRequisicoes();
      mostrarAviso({ type: 'success', text: 'Classificação atualizada.' });
    } catch (err) {
      mostrarAviso({ type: 'error',
        text: err?.response?.data?.error || err?.message || 'Falha ao atualizar classificação.',
      });
      notifyNetworkChange(err);
    } finally {
      setReqSaving(false);
    }
  }, [selectedReqId, reqInfoDraft.id_tipo_irregularidade, reqInfoDraft.id_subtipo_irregularidade, reqDetails, loadRequisicoes, notifyNetworkChange]);

  const handleAlertOpenProcess = useCallback(() => {
    const pid = alertModal.processoId;
    setAlertModal({ open: false, mensagem: '', processoId: null });
    if (pid) navigate(`/processos/${pid}`);
  }, [alertModal.processoId, navigate]);

  useEffect(() => {
    const handleOffline = () => {
      mostrarAviso({ type: 'warning', text: 'Conexão perdida. Recarregue a página se houver erro.' });
    };
    window.addEventListener('offline', handleOffline);
    return () => window.removeEventListener('offline', handleOffline);
  }, []);

  // =======================
  // UI: Alert modal
  // =======================
  const AlertModal = useMemo(() => {
    if (!alertModal.open) return null;

    return createPortal(
      <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
        <div className="absolute inset-0 bg-black/60" onClick={() => setAlertModal({ open: false, mensagem: '', processoId: null })} />
        <div className="relative w-full max-w-xl bg-[var(--panel-processos)] border panel-border rounded-lg shadow-xl p-5">
          <div className="flex items-center justify-between">
            <div className="text-lg font-bold">Novo alerta</div>
            <button
              className="btn-outline"
              type="button"
              onClick={() => setAlertModal({ open: false, mensagem: '', processoId: null })}
            >
              Fechar
            </button>
          </div>

          <div className="mt-3 text-sm whitespace-pre-wrap">{alertModal.mensagem}</div>

          <div className="mt-4 flex justify-end gap-2">
            <button
              className="btn-outline"
              type="button"
              onClick={() => setAlertModal({ open: false, mensagem: '', processoId: null })}
            >
              Ok
            </button>
            {alertModal.processoId ? (
              <button className="btn-themed" type="button" onClick={handleAlertOpenProcess}>
                Abrir processo #{alertModal.processoId}
              </button>
            ) : null}
          </div>
        </div>
      </div>,
      document.body,
    );
  }, [alertModal, handleAlertOpenProcess]);

  // =======================
  // Render
  // =======================
  const reqInfo = reqDetails || {};
  const reqUc = pickFirst(reqInfo, ['uc', 'UC']);
  const reqCliente = pickFirst(reqInfo, ['cliente', 'Cliente', 'razao_social_fatura', 'Razao Social Fatura']);
  const reqConc = pickFirst(reqInfo, ['concessionaria', 'Concessionaria']);
  const reqValor = pickFirst(reqInfo, ['ressarcimento_estimado', 'valor_estimado', 'valorEstimado']);
  const reqCriado = pickFirst(reqInfo, ['data_criacao', 'dataCriacao', 'created_at']);
  const reqCriadoPor = pickFirst(reqInfo, ['criado_por', 'criadoPor', 'nome_usuario']);
  const reqCriadoPorEmail = pickFirst(reqInfo, ['criado_por_email', 'criadoPorEmail']);
  const reqPeriodo = formatPeriodosIrregularidade(
    reqInfo.periodos_irregularidade ?? reqInfo.periodosIrregularidade,
  );
  const reqDescricao = pickFirst(reqInfo, ['descricao_irregularidade', 'descricaoIrregularidade']);
  const reqLink = pickFirst(reqInfo, ['link_fatura', 'linkFatura', 'link']);
  const reqIrregularidade = pickFirst(reqInfo, ['tipo_irregularidade', 'irregularidade', 'tipoIrregularidade'], '');
  const reqSubIrregularidade = pickFirst(
    reqInfo,
    ['subtipo_irregularidade', 'sub_irregularidade', 'subtipoIrregularidade'],
    '',
  );
  const { info: reqInfoHistoryItems, display: reqHistoryDisplayItems } = useMemo(
    () => splitHistoryItems(reqHistorico || []),
    [reqHistorico],
  );
  const reqHistoryGroups = useMemo(
    () => groupHistoryByStage(reqHistoryDisplayItems),
    [reqHistoryDisplayItems],
  );

  return (
    <div className="min-h-screen bg-[var(--bg)] text-[var(--fg)]">
      <div className="px-3 sm:px-4 py-3 space-y-4">
        <div>
            <div className="space-y-3 px-1 sm:px-2 bg-[var(--bg)]">
              <div className="sap-card border panel-border p-3 bg-[var(--card)]">
                <div className="flex items-center justify-between gap-2">
                  <div className="text-sm font-semibold">Requisições</div>
                  <div className="text-xs opacity-70">
                    {reqLoading
                      ? 'Carregando...'
                      : `Exibindo ${reqFilteredCount} de ${reqTotalByCols}`}
                  </div>
                </div>
                <div className="mt-2 flex items-center gap-2">
                  <input
                    className="input-themed w-full"
                    value={reqQuery}
                    onChange={(e) => setReqQuery(e.target.value)}
                    placeholder="Buscar por UC, cliente, concessionária..."
                  />
                  <button
                    type="button"
                    className="btn-outline text-xs"
                    onClick={() => setReqQuery('')}
                  >
                    Limpar
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                <div className="panel-bg-60 border panel-border rounded-lg p-3 text-center">
                  <div className="text-xs opacity-70">Nova Requisição</div>
                  <div className="text-lg font-bold text-[var(--fg)]">{reqCountsByCol.pendente}</div>
                </div>
                <div className="panel-bg-60 border panel-border rounded-lg p-3 text-center">
                  <div className="text-xs opacity-70">Em Análise</div>
                  <div className="text-lg font-bold text-[var(--fg)]">{reqCountsByCol.em_analise}</div>
                </div>
                <div className="panel-bg-60 border panel-border rounded-lg p-3 text-center">
                  <div className="text-xs opacity-70">Aprovado</div>
                  <div className="text-lg font-bold text-[var(--fg)]">{reqCountsByCol.aprovado}</div>
                </div>
                <div className="panel-bg-60 border panel-border rounded-lg p-3 text-center">
                  <div className="text-xs opacity-70">Rejeitado</div>
                  <div className="text-lg font-bold text-[var(--fg)]">{reqCountsByCol.rejeitado}</div>
                </div>
                <div className="col-span-2 sm:col-span-4 text-center text-xs opacity-70">
                  Total de requisições: {reqTotalByCols}
                </div>
              </div>

              {reqLoading ? (
                <div className="text-xs opacity-70 inline-flex items-center gap-2">
                  <Activity className="h-4 w-4 animate-spin opacity-70" />
                  Carregando requisições...
                </div>
              ) : null}

              <DndContext sensors={reqSensors} onDragEnd={handleReqDragEnd}>
                <div className="kanban-board flex justify-center gap-6 overflow-x-auto pb-2">
                  {Object.keys(reqFilteredColumns || {}).map((columnId) => (
                    <div
                      key={columnId}
                      className="glass-card border border-[var(--border)] text-[var(--fg)] rounded-lg p-3 w-80 flex-shrink-0 flex flex-col"
                    >
                      <h3 className="font-bold mb-4 px-2 text-sm uppercase tracking-wider flex items-center justify-center gap-2 text-center">
                        {columnId === 'Nova Requisição' && (
                          <img src="/Icones/requisicao.png" alt="" className="h-6 w-6 opacity-95" />
                        )}
                        {columnId === 'Em Análise' && (
                          <img src="/Icones/em_analise.png" alt="" className="h-4 w-4 opacity-90" />
                        )}
                        {columnId === 'Aprovado' && (
                          <img src="/Icones/aprovado.png" alt="" className="h-4 w-4 opacity-90" />
                        )}
                        {columnId === 'Rejeitado' && (
                          <img src="/Icones/rejeitado.png" alt="" className="h-4 w-4 opacity-90" />
                        )}
                        {columnId}
                      </h3>
                      <ReqDroppableColumn id={columnId}>
                        <div className="min-h-0 space-y-3 p-1 overflow-y-auto">
                          {(reqFilteredColumns[columnId] || []).map((req, idx) => {
                            const reqId = req?.id ?? req?.id_requisicao ?? req?.ID ?? req?.Id ?? `${columnId}-${idx}`;
                            return (
                              <ReqDraggableCard key={reqId} id={reqId} disabled={!isAdmin}>
                                <RequisicaoCard
                                  requisicao={req}
                                  onOpen={() =>
                                    openReqDrawer({
                                      ...(req || {}),
                                      id: req?.id ?? req?.id_requisicao ?? reqId,
                                      status: req?.status ?? columnId,
                                    })
                                  }
                                  onReject={handleRejectRequisicao}
                                  scoreData={scoreData}
                                  onScoreLoad={fetchScoreForRow}
                                />
                              </ReqDraggableCard>
                            );
                          })}
                        </div>
                      </ReqDroppableColumn>
                    </div>
                  ))}
                </div>
              </DndContext>

              {!reqLoading && reqFilteredCount === 0 && (
                <div className="mt-6 text-center text-sm opacity-70">
                  Nenhuma requisição encontrada com os filtros atuais.
                </div>
              )}
            </div>
        </div>

      {reqMoveOpen && (
        <MoverRequisicaoModal
          reqMoveTarget={reqMoveTarget}
          reqDestinoStatus={reqDestinoStatus}
          setReqDestinoStatus={setReqDestinoStatus}
          setReqDestinoColuna={setReqDestinoColuna}
          reqColToEtapa={reqColToEtapa}
          setReqDestinoEtapa={setReqDestinoEtapa}
          setReqDestinoSub={setReqDestinoSub}
          reqDestinoColuna={reqDestinoColuna}
          reqDestinoEtapa={reqDestinoEtapa}
          reqEtapas={reqEtapas}
          reqDestinoSub={reqDestinoSub}
          etapaSubMap={etapaSubMap}
          reqPreencherDeferimento={reqPreencherDeferimento}
          setReqPreencherDeferimento={setReqPreencherDeferimento}
          reqDefData={reqDefData}
          setReqDefData={setReqDefData}
          reqDefSimples={reqDefSimples}
          setReqDefSimples={setReqDefSimples}
          reqDefDobro={reqDefDobro}
          setReqDefDobro={setReqDefDobro}
          reqDefDataDobro={reqDefDataDobro}
          setReqDefDataDobro={setReqDefDataDobro}
          reqMoveComment={reqMoveComment}
          setReqMoveComment={setReqMoveComment}
          setReqMoveOpen={setReqMoveOpen}
          handleUpdateRequisicao={handleUpdateRequisicao}
        />
      )}

      </div>

      {AlertModal}

      {createPortal(
        <>

          {reqNovaModalOpen && (
            <NovaRequisicaoModal
              closeReqDrawer={closeReqDrawer}
              openReqInfoEdit={openReqInfoEdit}
              reqUc={reqUc}
              reqCliente={reqCliente}
              reqConc={reqConc}
              reqIrregularidade={reqIrregularidade}
              reqSubIrregularidade={reqSubIrregularidade}
              reqValor={reqValor}
              reqCriado={reqCriado}
              reqCriadoPor={reqCriadoPor}
              reqCriadoPorEmail={reqCriadoPorEmail}
              reqPeriodo={reqPeriodo}
              reqCounts={reqCounts}
              reqLink={reqLink}
              reqDescricao={reqDescricao}
              reqFaturas={reqFaturas}
              reqInfoDraft={reqInfoDraft}
              setReqInfoDraft={setReqInfoDraft}
              saveReqClassificacao={saveReqClassificacao}
              reqTiposIrregularidade={reqTiposIrregularidade}
              reqSubtiposIrregularidade={reqSubtiposIrregularidade}
              reqComentario={reqComentario}
              setReqComentario={setReqComentario}
              reqAnexoUploading={reqAnexoUploading}
              reqAnexoInputRef={reqAnexoInputRef}
              openReqAnexos={openReqAnexos}
              handleReqComment={handleReqComment}
              handleReqAnexar={handleReqAnexar}
              reqHistoricoLoading={reqHistoricoLoading}
              reqHistoryGroups={reqHistoryGroups}
              reqSaving={reqSaving}
              handleUpdateRequisicao={handleUpdateRequisicao}
              reqDetails={reqDetails}
              selectedReqId={selectedReqId}
            />
          )}

          {reqDrawerOpen && !reqNovaModalOpen && (
            <RequisicaoDrawer
              closeReqDrawer={closeReqDrawer}
              reqHistoricoOpen={reqHistoricoOpen}
              setReqEmailModalOpen={setReqEmailModalOpen}
              openReqInfoEdit={openReqInfoEdit}
              reqUc={reqUc}
              reqCliente={reqCliente}
              reqConc={reqConc}
              reqIrregularidade={reqIrregularidade}
              reqSubIrregularidade={reqSubIrregularidade}
              reqValor={reqValor}
              reqCriado={reqCriado}
              reqCriadoPor={reqCriadoPor}
              reqCriadoPorEmail={reqCriadoPorEmail}
              reqPeriodo={reqPeriodo}
              reqCounts={reqCounts}
              reqLink={reqLink}
              reqFaturas={reqFaturas}
              reqDescricao={reqDescricao}
              reqInfoHistoryItems={reqInfoHistoryItems}
              isPreDecisao={isPreDecisao}
              reqComentario={reqComentario}
              setReqComentario={setReqComentario}
              reqAnexoUploading={reqAnexoUploading}
              reqAnexoInputRef={reqAnexoInputRef}
              openReqAnexos={openReqAnexos}
              handleReqAnexar={handleReqAnexar}
              reqCanais={reqCanais}
              toggleReqCanal={toggleReqCanal}
              reqSaving={reqSaving}
              handleUpdateRequisicao={handleUpdateRequisicao}
              reqDetails={reqDetails}
              selectedReqId={selectedReqId}
              handleReqComment={handleReqComment}
              setReqEmailOpen={setReqEmailOpen}
              setReqEmailMinimized={setReqEmailMinimized}
              handleReqCriarProcesso={handleReqCriarProcesso}
              setReqHistoricoOpen={setReqHistoricoOpen}
              reqHistoricoLoading={reqHistoricoLoading}
              reqHistoryGroups={reqHistoryGroups}
              handleReqDeleteHistorico={handleReqDeleteHistorico}
              reqEmailOpen={reqEmailOpen}
              reqEmailMinimized={reqEmailMinimized}
              reqAnexosOpen={reqAnexosOpen}
              setReqAnexosOpen={setReqAnexosOpen}
              reqAnexosList={reqAnexosList}
            />
          )}

          {reqInfoEditOpen && (
            <EditarDadosModal
              setReqInfoEditOpen={setReqInfoEditOpen}
              reqInfoDraft={reqInfoDraft}
              setReqInfoDraft={setReqInfoDraft}
              reqSaving={reqSaving}
              saveReqInfoEdit={saveReqInfoEdit}
            />
          )}

          {reqEmailOpen && !reqEmailMinimized && (
            <EscreverEmailModal
              setReqEmailOpen={setReqEmailOpen}
              reqEmailPos={reqEmailPos}
              reqEmailDragRef={reqEmailDragRef}
              setReqEmailPos={setReqEmailPos}
              setReqEmailMinimized={setReqEmailMinimized}
              reqEmail={reqEmail}
              setReqEmail={setReqEmail}
              reqSaving={reqSaving}
              handleReqSendEmail={handleReqSendEmail}
            />
          )}

        </>,
        document.body,
      )}
      {reqEmailModalOpen && (
        <ReqEmailModal
          reqInfo={reqDetails || {}}
          reqFaturas={reqFaturas || []}
          onClose={() => setReqEmailModalOpen(false)}
        />
      )}

      <style>{`
        .btn-action { padding: 6px 10px; border-radius: 6px; color: white; font-size: 12px; font-weight: bold; display: flex; align-items: center; gap: 6px; justify-content: center; }
        .btn-press { transition: transform 120ms ease, box-shadow 120ms ease; }
        .btn-press:active { transform: translateY(1px); box-shadow: inset 0 2px 4px rgba(0,0,0,0.15); }
        .req-btn-email { background: #e8ddc9; color: #111; }
        .req-btn-ativos { background: var(--success); border-color: #d4af37; color: #d4af37; }
        .req-btn-analise { background: var(--warning); border-color: color-mix(in srgb, var(--warning) 70%, black); color: #3a2c00; }
        .req-btn-aprovar { background: var(--success); border-color: color-mix(in srgb, var(--success) 70%, black); color: #f5f0c5; }
        .req-btn-rejeitar { background: var(--danger); border-color: color-mix(in srgb, var(--danger) 70%, black); color: #fff2f2; }
      `}</style>
    </div>
  );
}
