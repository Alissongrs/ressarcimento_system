import React, { Fragment, useEffect, useMemo, useRef, useState, useCallback } from 'react';
import { avisarErro } from '../lib/avisarErro.js';
import { useNavigate, useParams } from 'react-router-dom';
import apiClient from '../services/apiClient';
import { useAuth } from '../context/AuthContext.jsx';
import ModalFaturaMontada from '../components/ModalFaturaMontada';
import AuditoriaRankings from '../components/AuditoriaRankings';
import AguaPanel from '../components/AguaPanel';
import UsinasPanel from '../components/UsinasPanel';
import AcerPanel from '../components/AcerPanel';
import EnergiaPanel from '../components/EnergiaPanel';
import CatalogoFichasModal from '../components/CatalogoFichasModal';
import { useCarteira, CelulaProcesso } from '../components/carteira';
import './controleProcessosV2.css'; // design system cpv2 (mesmo visual do Controle de Processos)
// Reaproveita a linguagem visual do "Controle de Processos" (classes cpv2-*)
// usadas pelo ModalFaturaMontada. Só importamos o css — não editamos nada nele.
import { medirTela } from '../lib/tempoTela';
import './controleProcessosV2.css';
import { getDecisao, getNomeEmpresa, calcRessEstimado, extractFichas, STATUS_POR_TAB, MOTOR_MODE, FRC_MODE, TABS, FICHA_COLORS, FICHA_DESCRICAO, fmtCurrency, fmtMesRef } from './analiseDesvio/comum.js';
import { PASSIBILIDADE_CONFIG, FichasBadge } from './analiseDesvio/Badges.jsx';
import { FiltrosBar, Card, SortTh } from './analiseDesvio/Tabela.jsx';
import { AcoesMenu, EncaminharPopup } from './analiseDesvio/AcoesDaLinha.jsx';
import { AnaliseIAModal } from './analiseDesvio/AnaliseIAModal.jsx';
import { CriarRequisicaoModal } from './analiseDesvio/CriarRequisicaoModal.jsx';
import { HistoricoDrawer } from './analiseDesvio/HistoricoDrawer.jsx';

export default function AnaliseDesvio() {
  const navigate = useNavigate();
  const { id: idParam } = useParams(); // /analise-desvio/:id → abre o modal pela URL

  const { user } = useAuth();
  // Aba "Apontamentos" (id 'aprovados') é RESTRITA ao Alisson (alisson.rodrigues@amee.com.br
  // / id_usuario=1). Os demais usuários têm "Auditados" como aba principal e não veem Apontamentos.
  const podeApontamentos = user?.email === 'alisson.rodrigues@amee.com.br' || Number(user?.user_id) === 1;
  const [tab, setTab] = useState('auditados');
  // aba Energia: visão no formato da aba Usinas (padrão) ou a lista detalhada anterior
  const [energiaVisao, setEnergiaVisao] = useState('nova');
  // 09/12/2026: abas com painel próprio (Água, Acer, Usinas, Energia visão nova) carregam os próprios
  // dados. Antes a tela clássica buscava junto até 5.000 faturas + motor + resumo + empresas e descartava.
  const painelProprio = tab === 'agua' || tab === 'acer' || tab === 'usinas'
    || (tab === 'auditados' && energiaVisao === 'nova');
  const [catalogoFichas, setCatalogoFichas] = useState(false); // painel de referência das 61 fichas
  const tabInicialSet = useRef(false);
  // Quando o usuário resolve (token do localStorage), o Alisson começa em Apontamentos.
  useEffect(() => {
    if (!user || tabInicialSet.current) return;
    tabInicialSet.current = true;
    if (podeApontamentos) setTab('aprovados');
  }, [user, podeApontamentos]);
  // Guard: só admin (Alisson) permanece/entra nas abas Apontamentos e Inconclusivos.
  useEffect(() => {
    if (!podeApontamentos && (tab === 'aprovados' || tab === 'inconclusivos')) setTab('auditados');
  }, [podeApontamentos, tab]);
  const [showRanking, setShowRanking] = useState(false);
  // Aba Apontamentos (aprovados): mescla FDE + lacunas sgeeasy (Outlier) e pagina no client.
  const clientPag = tab === 'aprovados' || tab === 'auditados' || tab === 'inconclusivos';
  // Sub-aba de empresa dentro de cada tab principal. 'todos' = sem filtro.
  // empresasDisponiveis vem do backend dinamicamente — quando uma nova empresa
  // tiver faturas no status atual, ela aparece como aba automaticamente.
  const [empresaSelecionada, setEmpresaSelecionada] = useState('todos');
  const [empresasDisponiveis, setEmpresasDisponiveis] = useState([]);
  const [ficha, setFicha] = useState('f02');
  const [fichaCounts, setFichaCounts] = useState({});
  const [filtros, setFiltros] = useState({
    empresa: '', busca: '', valorMin: '', valorMax: '', desvioMin: '', periodoIni: '', periodoFim: '',
    passibilidade: '',
  });
  // 03/12/2026: carteira (UC + mês já em processo/requisição) e busca INDEPENDENTE por aba
  const carteira = useCarteira();
  const buscaPorAba = useRef({});
  // ao trocar de aba, volta o texto que estava NAQUELA aba (as outras abas têm a própria barra)
  useEffect(() => { setFiltros((f) => ({ ...f, busca: buscaPorAba.current[tab] ?? '' })); }, [tab]);
  useEffect(() => { buscaPorAba.current[tab] = filtros.busca; }, [filtros.busca]); // eslint-disable-line react-hooks/exhaustive-deps

  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [showMatriz, setShowMatriz] = useState(true);
  // Ordenação da tabela: { col, dir } onde dir = 'asc' | 'desc'
  const [sort, setSort] = useState({ col: 'id', dir: 'desc' });
  // Paginação server-side real (08/07/2026): 100 linhas por página, server
  // recebe ?limit=100&offset=(page-1)*100 a cada mudança de página.
  // "Anterior/Próxima" refazem o fetch; total de páginas vem do KPI (agg.total).
  const [limitAtual, setLimitAtual] = useState(30);
  const [rawCount, setRawCount] = useState(0);
  // ⭐ Ao clicar num apontamento, abre o ModalFaturaMontada (dialog centralizado)
  // com a fatura completa + gráfico + tabela de meses. Substitui a antiga
  // expansão inline (LinhaExpandida), que foi removida.
  const [modalFatura, setModalFatura] = useState(null);

  // Abre o modal a partir da URL /analise-desvio/:id. Busca a linha por id (que traz o uid)
  // e deixa o próprio modal carregar todos os campos flat via /faturas-extraidas/:uid.
  useEffect(() => {
    if (!idParam) return;
    let cancel = false;
    apiClient.get('/api/v1/faturas/fde-analise', { params: { id: idParam, limit: 1 } })
      .then((res) => {
        if (cancel) return;
        const arr = Array.isArray(res.data) ? res.data : (res.data?.rows ?? []);
        setModalFatura(arr[0] || { id: Number(idParam) });
      })
      .catch(() => { if (!cancel) setModalFatura({ id: Number(idParam) }); });
    return () => { cancel = true; };
  }, [idParam]);  

  // ⭐ Paginação server-side: PAGE_SIZE alinhado com limitAtual (100) — cada
  // página buscada é a página exibida (sem paginação client-side em cima).
  // Mudar `page` dispara refetch com offset = (page-1)*PAGE_SIZE.
  // 09/12/2026: 30 por página (antes 100). Abas que carregam tudo (carregaTudo) fatiam no navegador.
  const PAGE_SIZE = 30;
  const [page, setPage] = useState(1);
  // Busca/valor/período filtram no navegador: com algum deles ativo a aba carrega TUDO e só então
  // pagina, para a busca achar o caso em qualquer página (não só na página atual do servidor).
  const filtroLocal = !!(String(filtros.busca || '').trim() || filtros.valorMin || filtros.valorMax
    || filtros.periodoIni || filtros.periodoFim);
  const carregaTudo = clientPag || filtroLocal;
  // página pedida ao servidor: quando carrega tudo, trocar de página NÃO busca de novo
  const pageServidor = carregaTudo ? 1 : page;

  // Resumo agregado GLOBAL (não paginado) vindo do servidor — total/valor/ressarcimento
  // de TODOS os apontamentos do escopo (todas as empresas ou só a selecionada).
  const [agg, setAgg] = useState(null);
  // Filtro de SEGMENTO (seleciona só um; afeta tabela + KPIs). Default "todos"
  // pra abrir mostrando tudo — o analista filtra depois se quiser.
  const [segmento, setSegmento] = useState('todos');
  // Separar por tipo de apontamento: '' = todas, ou F01/F02/F04/F05.
  // Default F02 (desvio de média) — é o que gera ressarcimento.
  const [fichaSel, setFichaSel] = useState('F02');

  // Mapa UC → requisições persistentes (criadas pelo fluxo completo)
  const [reqMap, setReqMap] = useState({});

  // requisições por UC: só a tabela clássica usa; carrega uma vez, quando ela aparece
  const reqMapCarregado = useRef(false);
  useEffect(() => {
    if (painelProprio || reqMapCarregado.current) return;
    reqMapCarregado.current = true;
    apiClient.get('/api/v1/requisicoes', { params: { limit: 5000 } })
      .then(r => {
        const data = Array.isArray(r.data) ? r.data : (r.data?.rows ?? []);
        const map = {};
        data.forEach(req => {
          const uc = String(req.uc ?? '').trim();
          if (!uc) return;
          if (!map[uc]) map[uc] = [];
          map[uc].push(req);
        });
        setReqMap(map);
      })
      .catch(() => { reqMapCarregado.current = false; });
  }, [painelProprio]);

  const toggleSort = useCallback((col) => {
    setSort(s => s.col === col
      ? { col, dir: s.dir === 'asc' ? 'desc' : 'asc' }
      : { col, dir: 'asc' }
    );
  }, []);

  const sortValue = (row, col) => {
    const d = getDecisao(row);
    switch (col) {
      case 'id':           return Number(row.id) || 0;
      case 'uc':           return String(row.UC ?? row.uc ?? '');
      case 'cliente':      return getNomeEmpresa(row).toLowerCase();
      case 'concessionaria': return String(row.Concessionaria ?? row.concessionaria ?? '').toLowerCase();
      case 'mes':          return String(row.Mes_Ref ?? row.mes_ref ?? '');
      case 'valor':        return Number(row.RS_Total_Fatura ?? row.valor ?? 0);
      case 'desvio':       return Number(row.desvio_pct_max ?? 0);
      case 'status_ia':    return String(d?.decisao_final ?? 'PENDENTE');
      case 'passibilidade': {
        // ordena por prioridade definida em PASSIBILIDADE_CONFIG (1 = mais grave)
        const cfg = PASSIBILIDADE_CONFIG[row.status_passibilidade];
        return cfg?.prioridade ?? 99;
      }
      case 'confianca':    return Number(d?.confianca_final ?? 0);
      case 'ressarcimento': return calcRessEstimado(row);
      case 'resultado_em': {
        if (!row.resultado_em) return 0;
        const t = new Date(row.resultado_em).getTime();
        return Number.isNaN(t) ? 0 : t;
      }
      default: return 0;
    }
  };

  const [menuRow, setMenuRow] = useState(null);
  const [menuAnchor, setMenuAnchor] = useState(null);
  const [modalIA, setModalIA] = useState(null);
  const [modalReq, setModalReq] = useState(null);
  const [drawerHist, setDrawerHist] = useState(null);
  const [confirmReject, setConfirmReject] = useState(null); // row a ser rejeitado
  const [rejecting, setRejecting] = useState(false);
  const [encaminhar, setEncaminhar] = useState(null); // row cuja unidade será encaminhada (zip/OCR)

  const doRejeitar = useCallback(async () => {
    if (!confirmReject) return;
    setRejecting(true);
    try {
      const rejId = confirmReject.id;
      await apiClient.post(`/api/v1/faturas/${rejId}/rejeitar-fde`, {
        motivo: 'rejeitado pela tela AnaliseDesvio',
        regras: extractFichas(confirmReject.fichas_aplicadas), // rejeição vale para estas regras
      });
      setConfirmReject(null);
      // Atualização LOCAL (sem reload da lista toda): marca só esta linha como rejeitada
      // → risco vermelho. Evita re-baixar até 5.000 linhas a cada rejeição.
      setRows(prev => prev.map(x => String(x.id) === String(rejId) ? { ...x, _rejeitado: true } : x));
    } catch (e) {
      alert('Falha ao rejeitar: ' + (e?.response?.data?.error || e.message));
    } finally {
      setRejecting(false);
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [confirmReject?.id]);

  // Carrega contagem de fichas por tipo a partir de FATURA_DADOS_EXTRAIDOS
  useEffect(() => {
    apiClient.get('/api/v1/faturas/fde-ficha-resumo')
      .then(r => {
        const c = {};
        (r.data?.fichas ?? []).forEach(f => { c[f.key] = f.total; });
        setFichaCounts(c);
      })
      .catch((e) => avisarErro('Não consegui carregar a contagem por ficha.', e));
  }, []);

  // Carrega lista de empresas disponíveis para o status atual.
  // Sub-abas aparecem/somem conforme o backend retorna empresas com faturas
  // no status selecionado. Reseta a sub-aba quando muda a tab principal.
  useEffect(() => {
    if (painelProprio) return; // a lista de empresas só aparece na tabela clássica
    // FRC_MODE também usa a lista dinâmica — as empresas com fatura na FDE
    // são as mesmas que existem no sgeeasy pra este cliente. Se preferir a
    // lista canônica do sgeeasy, criar endpoint /desvio/frc/empresas depois.
    apiClient
      .get('/api/v1/faturas/fde-analise/empresas', {
        params: { status: tab === 'aprovados' ? '' : STATUS_POR_TAB[tab], ...(MOTOR_MODE ? { motor: 1 } : {}) },
      })
      .then((r) => {
        const lista = Array.isArray(r.data) ? r.data : [];
        setEmpresasDisponiveis(lista);
        // Se a empresa selecionada não está mais na lista, volta pra "todos"
        if (
          empresaSelecionada !== 'todos' &&
          !lista.some((e) => String(e.cod_empresa) === String(empresaSelecionada))
        ) {
          setEmpresaSelecionada('todos');
        }
      })
      .catch(() => setEmpresasDisponiveis([]));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab, painelProprio]);

  // Carrega rows ao mudar tab/ficha/filtros — fonte: FATURA_DADOS_EXTRAIDOS via /fde-analise
  const reload = useCallback(async () => {
    setLoading(true); setError('');
    const fimMedicao = medirTela('auditoria', tab); // lib/tempoTela.js
    let medicaoOk = false;
    try {
      // ⭐ FRC_MODE: fonte = Faturas_Registradas_Cache (sgeeasy) via /desvio/frc.
      // "todos" traz todas empresas de uma vez (backend remove filtro Cod_Empresa).
      if (FRC_MODE) {
        const emp = (empresaSelecionada && empresaSelecionada !== 'todos') ? empresaSelecionada : 'todos';
        const res = await apiClient.get('/api/v1/desvio/frc', { params: { empresa: emp } });
        let data = Array.isArray(res.data) ? res.data : (res.data?.rows ?? []);
        const q = String(filtros.busca || '').trim().toLowerCase();
        if (q) {
          data = data.filter(r =>
            String(r.id ?? '').toLowerCase().includes(q) ||
            String(r.UC ?? '').toLowerCase().includes(q) ||
            String(r.RAZAO_SOCIAL ?? r.razao_social ?? r.cliente ?? r.nome_cliente ?? '').toLowerCase().includes(q) ||
            String(r.Concessionaria ?? '').toLowerCase().includes(q));
        }
        if (filtros.valorMin)  data = data.filter(r => Number(r.RS_Total_Fatura ?? 0) >= Number(filtros.valorMin));
        if (filtros.valorMax)  data = data.filter(r => Number(r.RS_Total_Fatura ?? 0) <= Number(filtros.valorMax));
        if (filtros.desvioMin) data = data.filter(r => Number(r.desvio_pct_max ?? 0) >= Number(filtros.desvioMin));
        if (filtros.periodoIni) data = data.filter(r => String(r.Mes_Ref ?? '') >= filtros.periodoIni);
        if (filtros.periodoFim) data = data.filter(r => String(r.Mes_Ref ?? '') <= filtros.periodoFim);
        setRows(data);
        medicaoOk = true;
        return;
      }

      // ⭐ Aba Inconclusivos: apontamentos do sgeeasy (F01–F05) casados à fatura do
      // FDE por `uid` (fde_id). O sgeeasy só alimenta o flag; a fatura é a do FDE.
      if (tab === 'inconclusivos') {
        const gap = await apiClient.get('/api/v1/faturas/fde-analise/sgeeasy-gap');
        const lac = gap.data?.lacunas?.items || [];
        let data = lac.map((l) => ({
          id: l.fde_id || l.id,          // aponta pro id do FDE quando existe
          fde_id: l.fde_id || null,
          uid: l.uid,
          UC: l.UC,
          cod_empresa: l.cod_empresa,
          Concessionaria: l.concessionaria,
          Mes_Ref: l.mes_ref,
          RS_Total_Fatura: l.rs_total_fatura,
          desvio_pct_max: l.desvio_pct_max,
          fichas_aplicadas: l.fichas_aplicadas,
          categoria_desvio: l.categoria_desvio,
          valor_energia_ativa: 0,
          // fonte 'fde' quando temos a fatura no FDE (abre o modal do FDE); senão sgeeasy
          fonte: l.fde_id ? 'fde' : 'sgeeasy',
          Link: l.link,
        }));
        const q = String(filtros.busca || '').trim().toLowerCase();
        if (q) {
          data = data.filter(r =>
            String(r.id ?? '').toLowerCase().includes(q) ||
            String(r.UC ?? '').toLowerCase().includes(q) ||
            String(r.RAZAO_SOCIAL ?? r.razao_social ?? r.cliente ?? r.nome_cliente ?? '').toLowerCase().includes(q) ||
            String(r.Concessionaria ?? '').toLowerCase().includes(q));
        }
        if (filtros.valorMin)  data = data.filter(r => Number(r.RS_Total_Fatura ?? 0) >= Number(filtros.valorMin));
        if (filtros.valorMax)  data = data.filter(r => Number(r.RS_Total_Fatura ?? 0) <= Number(filtros.valorMax));
        if (filtros.periodoIni) data = data.filter(r => String(r.Mes_Ref ?? '') >= filtros.periodoIni);
        if (filtros.periodoFim) data = data.filter(r => String(r.Mes_Ref ?? '') <= filtros.periodoFim);
        setRawCount(data.length);
        setRows(data);
        medicaoOk = true;
        return;
      }

      // empresaSelecionada (sub-aba) tem prioridade sobre filtros.empresa.
      const empresaFinal =
        empresaSelecionada !== 'todos' ? empresaSelecionada : (filtros.empresa || undefined);
      const params = {
        // Apontamentos (aprovados) traz tudo e pagina no client (pra mesclar sgeeasy);
        // demais abas mantêm paginação server-side.
        limit: carregaTudo ? 5000 : limitAtual,
        offset: carregaTudo ? 0 : (pageServidor - 1) * limitAtual,
        empresa: empresaFinal,
        // Apontamentos (clientPag): status vazio traz CONFIRMADO+INCONCLUSIVO (todos os
        // apontados não-rejeitados). Demais abas filtram pelo status da aba.
        status: clientPag ? '' : STATUS_POR_TAB[tab],
        // ⭐ v19 — filtro server-side por passibilidade
        passibilidade: filtros.passibilidade || undefined,
        // ⭐ motor novo (F01-F05 ao vivo sobre a FDE)
        ...(MOTOR_MODE ? { motor: 1 } : {}),
        // ⭐ aba Auditados: filtra o set verificado no servidor (não estoura o teto
        // da paginação do motor, que cortava a linha de maior ressarcimento).
        ...(tab === 'auditados' ? { auditado: 1 } : {}),
        // ⭐ aba Inconclusivos (repurposada): fila de triagem (motor apontou p/
        // Equatorial+Celesc, fora de Auditados) — filtra por flag no servidor.
        ...(tab === 'inconclusivos' ? { triagem: 1 } : {}),
        // ⭐ recorte do parque (mesmos filtros dos KPIs) + separação por ficha
        ...(segmento && segmento !== 'todos' ? { segmento } : {}),
        ...(fichaSel ? { ficha: fichaSel } : {}),
      };

      const res = await apiClient.get('/api/v1/faturas/fde-analise', { params });
      let data = Array.isArray(res.data) ? res.data : (res.data?.rows ?? []);
      setRawCount(data.length); // quantas o servidor devolveu (antes dos filtros client)

      // Filtros client-side: busca por texto, valor e período
      const buscaQ = String(filtros.busca || '').trim();
      if (buscaQ) {
        const q = buscaQ.toLowerCase();
        data = data.filter(r =>
          String(r.id ?? '').toLowerCase().includes(q) ||
          String(r.numero_instalacao ?? '').toLowerCase().includes(q) ||
          String(r.codigo_uc ?? '').toLowerCase().includes(q) ||
          String(r.UC ?? '').toLowerCase().includes(q) ||
          String(r.Concessionaria ?? '').toLowerCase().includes(q) ||
          String(r.RAZAO_SOCIAL ?? r.razao_social ?? r.cliente ?? r.nome_cliente ?? '').toLowerCase().includes(q)
        );
      }
      if (filtros.valorMin) data = data.filter(r => Number(r.RS_Total_Fatura ?? 0) >= Number(filtros.valorMin));
      if (filtros.valorMax) data = data.filter(r => Number(r.RS_Total_Fatura ?? 0) <= Number(filtros.valorMax));
      if (filtros.periodoIni) data = data.filter(r => String(r.Mes_Ref ?? '') >= filtros.periodoIni);
      if (filtros.periodoFim) data = data.filter(r => String(r.Mes_Ref ?? '') <= filtros.periodoFim);

      // ⭐ Aba "Auditados": SOMENTE faturas VERIFICADAS contra a fatura (flag
      // auditado=1 gravada no banco após a reconciliação). NÃO usa a classificação
      // do motor ao vivo (que pega erro de extração — ex.: leitura lida como consumo).
      // Só entra aqui o que foi conferido de verdade.
      if (tab === 'auditados') {
        // Regra (30/07): "Auditados" só lista apontamentos COM valor a ressarcir —
        // ressarcimento_estimado > 0 (obrigatório). Exclui auditado=1 sem apontamento E
        // apontados sem base de cálculo (R$0). Espelha o RebuildAuditados (est > 0).
        data = data.filter(r => Number(r.auditado ?? 0) === 1 && Number(r.ressarcimento_estimado ?? 0) > 0);
      }

      // Filtro de erro real — só aplica em CONFIRMADO. Para REFUTADO e
      // INCONCLUSIVO, a IA já decidiu sobre cada caso e o usuário precisa ver
      // o universo inteiro pra auditar (mesmo registros com motor SQL zerado,
      // que é a maioria pós-pipeline IA).
      //
      // Em CONFIRMADO:
      //   - SEMPRE aparece: pico positivo ≥ +80% (forte indicador F02/F03)
      //   - APARECE: tem flag F02-F09 (IA ou motor) E desvio > -30% (não é descida)
      //   - SEMPRE escondido: descida grande (refaturamento, consumo zero, mês
      //     de obra) — não é erro pra análise de desvio, mesmo se a IA confirmou
      //     algo (caso típico de IA alucinando F03 em meses de consumo mínimo)
      const statusAtual = STATUS_POR_TAB[tab];
      // Em MOTOR_MODE o backend já devolve só os apontamentos reais do motor
      // (F01-F05) — não re-filtra client-side (senão F01-only some, pois F01
      // não casa com o regex F0[2-9] do filtro antigo).
      if (!MOTOR_MODE && statusAtual === 'CONFIRMADO') {
        data = data.filter(r => {
          const desv = Number(r.desvio_pct_max ?? 0);
          if (desv >= 80) return true;
          if (desv < -30) return false; // descida — esconde mesmo com flag
          const d = getDecisao(r);
          const conf = d?.fichas_confirmadas;
          if (Array.isArray(conf) && conf.length > 0) {
            if (conf.some((s) => /^F0[2-9]$/.test(String(s).toUpperCase().trim()))) return true;
          }
          const motor = extractFichas(r.fichas_aplicadas);
          if (Array.isArray(motor) && motor.some((s) => /^F0[2-9]$/.test(String(s).toUpperCase().trim()))) return true;
          return false;
        });
      }

      // Os apontamentos do sgeeasy foram movidos para a aba "Inconclusivos"
      // (casados à fatura do FDE por uid). Apontamentos = só motor FDE.

      setRows(data);
      medicaoOk = true;
    } catch (e) {
      setError(e?.response?.data?.error || 'Falha ao carregar faturas.');
      setRows([]);
    } finally {
      setLoading(false);
      fimMedicao(medicaoOk);
    }
  }, [tab, ficha, filtros, empresaSelecionada, limitAtual, segmento, fichaSel, pageServidor, carregaTudo, clientPag]);

  // abas com painel próprio não usam esta carga (ver painelProprio)
  useEffect(() => { if (!painelProprio) reload(); }, [reload, painelProprio]);

  // Busca o resumo agregado GLOBAL do escopo (independe da paginação): "Todas" →
  // soma de todas as empresas; empresa selecionada → só dela. Reaproveita o cache
  // do motor no backend, então é barato.
  useEffect(() => {
    if (FRC_MODE) { setAgg(null); return; }
    if (painelProprio) return; // resumo só aparece na tabela clássica
    const empresaFinal =
      empresaSelecionada !== 'todos' ? empresaSelecionada : (filtros.empresa || undefined);
    let cancel = false;
    apiClient
      .get('/api/v1/faturas/fde-analise/resumo', {
        params: {
          empresa: empresaFinal,
          status: clientPag ? '' : STATUS_POR_TAB[tab],
          ...(MOTOR_MODE ? { motor: 1 } : {}),
          ...(segmento && segmento !== 'todos' ? { segmento } : {}),
          ...(fichaSel ? { ficha: fichaSel } : {}),
        },
      })
      .then((r) => { if (!cancel) setAgg(r.data || null); })
      .catch(() => { if (!cancel) setAgg(null); });
    return () => { cancel = true; };
  }, [tab, empresaSelecionada, filtros.empresa, segmento, fichaSel, painelProprio]);

  // Volta pra página 1 só quando muda filtro/ordenação (NÃO quando o limit sobe
  // pra carregar mais — senão perderíamos a página funda que o usuário navegou).
  useEffect(() => { setPage(1); }, [tab, ficha, filtros, empresaSelecionada, sort, segmento, fichaSel]);

  // Agrupar por UC (1 linha por unidade) — ligado por padrão nas abas de apontamentos.
  const [agrupar, setAgrupar] = useState(true);

  // Ordenação aplicada às linhas
  const sortedRows = useMemo(() => {
    const arr = [...rows];
    arr.sort((a, b) => {
      const va = sortValue(a, sort.col);
      const vb = sortValue(b, sort.col);
      let cmp;
      if (typeof va === 'number' && typeof vb === 'number') cmp = va - vb;
      else cmp = String(va).localeCompare(String(vb), 'pt-BR', { numeric: true });
      return sort.dir === 'asc' ? cmp : -cmp;
    });
    return arr;
  }, [rows, sort]);

  // Agrupamento por UC: 1 linha por unidade (colapsa os N meses do mesmo medidor).
  // Só nas abas que carregam tudo (clientPag). Linha representante = maior ressarcimento;
  // guarda _grupoN (qtde de meses apontados) e _grupoRess (soma) para o render.
  const displayRows = useMemo(() => {
    if (!(clientPag && agrupar)) return sortedRows;
    const key = (r) => String(r?.UC ?? r?.uc ?? r?.codigo_uc ?? r?.numero_instalacao ?? '').trim();
    const groups = new Map();
    for (const r of sortedRows) {
      const k = key(r) || ('#' + r.id);
      if (!groups.has(k)) groups.set(k, []);
      groups.get(k).push(r);
    }
    const out = [];
    for (const [, arr] of groups) {
      if (arr.length === 1) { out.push(arr[0]); continue; }
      const rep = arr.reduce((a, b) => (Number(b.ressarcimento_estimado || 0) > Number(a.ressarcimento_estimado || 0) ? b : a), arr[0]);
      const somaRess = arr.reduce((s, x) => s + Number(x.ressarcimento_estimado || 0), 0);
      out.push({ ...rep, _grupoN: arr.length, _grupoRess: somaRess });
    }
    out.sort((a, b) => {
      const va = sortValue(a, sort.col), vb = sortValue(b, sort.col);
      let cmp;
      if (typeof va === 'number' && typeof vb === 'number') cmp = va - vb;
      else cmp = String(va).localeCompare(String(vb), 'pt-BR', { numeric: true });
      return sort.dir === 'asc' ? cmp : -cmp;
    });
    return out;
  }, [sortedRows, clientPag, agrupar, sort]);

  // Paginação server-side: cada página vem pronta do server via LIMIT+OFFSET.
  // O total de páginas usa agg.total (KPI global do endpoint /resumo). Sem
  // fatiamento client-side — sortedRows já é a página atual ordenada.
  // Apontamentos (clientPag): tudo já veio; fatiamento e total no client.
  // Demais abas: paginação server-side (sortedRows já é a página do server).
  const totalGlobal = carregaTudo ? displayRows.length : (Number(agg?.total) || rows.length || 0);
  const totalPaginasLocal = Math.max(1, Math.ceil(totalGlobal / PAGE_SIZE));
  const pageSafe = Math.min(page, totalPaginasLocal);
  const servidorTemMais = pageSafe < totalPaginasLocal;
  const pagedRows = carregaTudo
    ? displayRows.slice((pageSafe - 1) * PAGE_SIZE, pageSafe * PAGE_SIZE)
    : sortedRows; // já é a página do server
  const irProxima = () => {
    if (pageSafe < totalPaginasLocal) setPage(pageSafe + 1);
  };
  const irAnterior = () => {
    if (pageSafe > 1) setPage(pageSafe - 1);
  };

  // Resumo — total/valor/ressarcimento vêm do agregado GLOBAL do servidor (todo o
  // escopo, não só a página carregada); confiança média fica das linhas carregadas.
  const resumo = useMemo(() => {
    const conf = rows.length
      ? rows.reduce((s, r) => s + Number(getDecisao(r)?.confianca_final ?? 0), 0) / rows.length
      : 0;
    // Distribuição por ficha no Apontamentos (clientPag): calculada das próprias linhas
    // carregadas — cada apontamento conta em UMA ficha (a principal) + "Sem ficha" pro
    // resto, de forma que a soma das fichas SEMPRE bate com o total de Faturas (Apontamentos).
    const fichasFromRows = () => {
      const cnt = {};
      for (const r of rows) {
        const fs = extractFichas(r.fichas_aplicadas);
        const key = fs.length ? fs[0].toUpperCase() : 'Sem ficha';
        cnt[key] = (cnt[key] || 0) + 1;
      }
      return cnt;
    };
    // Totais globais do FDE (sempre do backend /resumo).
    const gTotFat = Number(agg?.total_faturas_analisadas) || 0;
    const gTotUCs = Number(agg?.total_ucs) || 0;

    // Abas client (Apontamentos/Inconclusivos): TODO o BI é calculado das linhas
    // carregadas, pra reconciliar com o total exibido e funcionar na Inconclusivos
    // (que não tem agg do motor). Ressarcimento usa energia ativa; se ausente
    // (linhas sgeeasy), cai pro RS_Total_Fatura como base aproximada.
    if (clientPag) {
      const valor = rows.reduce((s, r) => s + Number(r.RS_Total_Fatura ?? r.valor ?? 0), 0);
      // Ressarcimento: para auditados usa o valor canônico gravado (tabela
      // FATURA_APONTAMENTOS_AUDITADOS, via r.ressarcimento_estimado — com fallback
      // rs_kwh_total). Demais linhas: cálculo ao vivo calcRessEstimado (base energia
      // ativa × d/(1+d) × fator). NUNCA usar RS_Total_Fatura como base — infla.
      // 03/12/2026: UC + mês que já tem processo/requisição é CARTEIRA, não oportunidade — sai do total.
      let ressBruto = 0; let ressCart = 0; let nCart = 0;
      rows.forEach((r) => {
        const v = Number(r.ressarcimento_estimado) > 0 ? Number(r.ressarcimento_estimado) : calcRessEstimado(r);
        if (carteira.procurar(r.UC ?? r.uc ?? r.numero_instalacao, r.Mes_Ref ?? r.mes_referencia).noMes) { ressCart += v; nCart += 1; }
        else ressBruto += v;
      });
      // Ressarcimento 100% (valor cheio) em TODAS as abas — retenção de 42% removida
      // por decisão do usuário (Apontamentos, Auditados, Inconclusivos, Água e Acer = 100%).
      const ress = ressBruto;
      const ds = rows.map(r => Number(r.desvio_pct_max ?? 0)).filter(v => v > 0).sort((a, b) => a - b);
      const mediana = ds.length
        ? (ds.length % 2 ? ds[(ds.length - 1) / 2] : (ds[ds.length / 2 - 1] + ds[ds.length / 2]) / 2)
        : 0;
      return {
        total: rows.length,
        valor,
        ress,
        ressCart,
        nCart,
        ticket: rows.length - nCart > 0 ? ress / (rows.length - nCart) : 0,
        desvioMedio: mediana,
        fichas: fichasFromRows(),
        totalFaturasAnalisadas: gTotFat,
        totalUCs: gTotUCs,
        conf,
      };
    }
    if (agg) {
      return {
        total: Number(agg.total) || 0,
        valor: Number(agg.valor) || 0,
        ress: Number(agg.ressarcimento) || 0,
        ticket: Number(agg.ticket_medio) || 0,
        desvioMedio: Number(agg.desvio_medio) || 0,
        fichas: agg.fichas || {},
        totalFaturasAnalisadas: gTotFat,
        totalUCs: gTotUCs,
        conf,
      };
    }
    return {
      total: rows.length, valor: 0, ress: 0, ticket: 0, desvioMedio: 0, fichas: {},
      totalFaturasAnalisadas: gTotFat, totalUCs: gTotUCs, conf,
    };
  }, [rows, agg, clientPag, tab, carteira]);

  const handleClickRow = useCallback((row, e) => {
    e.stopPropagation();
    const rect = e.currentTarget.getBoundingClientRect();
    setMenuAnchor(rect);
    setMenuRow(row);
  }, []);

  const handleAction = useCallback((kind) => {
    const row = menuRow;
    setMenuRow(null);
    if (!row) return;
    if (kind === 'ia') setModalIA(row);
    else if (kind === 'requisicao') setModalReq(row);
    else if (kind === 'historico') setDrawerHist(row.UC ?? row.uc);
    else if (kind === 'encaminhar') setEncaminhar(row);
  }, [menuRow]);

  const tabAtual = TABS.find(t => t.id === tab);

  return (
    <div className="cpv2-root">
      <main className="cpv2-page" style={{ display: 'flex', flexDirection: 'column', gap: 14, minHeight: 0 }}>
      {/* Header */}
      <div className="flex items-center justify-between flex-wrap gap-3">
        <div>
          <h1 className="text-2xl font-bold">Auditoria de Faturas</h1>
          <div className="text-xs opacity-60 mt-0.5">
            Apontamentos identificados pelas regras F01–F05
          </div>
        </div>
        <div className="flex items-center gap-2">
          <button
            onClick={() => navigate('/ocr-lote')}
            title="OCR Inteligente — auditar faturas em lote (até 300 PDFs)"
            style={{
              display: 'flex', alignItems: 'center', gap: 6,
              padding: '8px 16px', borderRadius: 10, fontWeight: 800, fontSize: 13, color: '#fff',
              border: '1px solid rgba(255,255,255,0.35)', cursor: 'pointer', letterSpacing: '.01em',
              background: 'linear-gradient(135deg, #1d4ed8 0%, #3b82f6 46%, #60a5fa 100%)',
              boxShadow: '0 6px 16px rgba(29,78,216,0.34), inset 0 1px 0 rgba(255,255,255,0.45)',
            }}
          >
            <span style={{ fontSize: 15 }}>⚡</span> OCR Inteligente
          </button>
          <button
            onClick={() => setShowRanking((v) => !v)}
            className="cpv2-btn"
            title="Rankings (top 5 clientes)"
            style={showRanking ? { borderColor: '#7c6f9c', color: '#7c6f9c' } : undefined}
          >
            🏆 Ranking
          </button>
          <button onClick={reload} className="cpv2-btn cpv2-btn--primary">
            Atualizar
          </button>
        </div>
      </div>

      {/* Painel de rankings (pódio) — escondido; abre no botão 🏆 */}
      {showRanking && <AuditoriaRankings />}

      {/* Tabs de status (decisão IA) — ocultas em FRC_MODE (não há IA na FRC) */}
      {!FRC_MODE && (
      <div className="flex gap-1 border-b border-[var(--cpv2-border)]">
        {TABS.filter(t => (t.id !== 'aprovados' || podeApontamentos) && (t.id !== 'inconclusivos' || podeApontamentos)).map(t => {
          const ativo = tab === t.id;
          return (
            <button key={t.id} onClick={() => setTab(t.id)}
              className="px-5 py-2.5 text-sm font-semibold border-b-2 transition -mb-px"
              style={{
                borderColor: ativo ? t.cor : 'transparent',
                color: ativo ? t.cor : 'var(--cpv2-text)',
                opacity: ativo ? 1 : 0.55,
              }}>
              {t.label}
              <span className="ml-1 text-[10px] opacity-60">· {t.sub}</span>
            </button>
          );
        })}
        <button onClick={() => setCatalogoFichas(true)}
          className="ml-auto self-center px-3 py-1 my-1 text-xs font-semibold rounded-md"
          style={{ color: 'var(--accent)',
                   border: '1px solid color-mix(in srgb, var(--accent) 40%, transparent)',
                   background: 'color-mix(in srgb, var(--accent) 10%, transparent)' }}
          title="Abrir o catálogo com a explicação das 61 fichas (o que é + como conferir)">
          📖 Catálogo de fichas
        </button>
      </div>
      )}

      <CatalogoFichasModal open={catalogoFichas} onClose={() => setCatalogoFichas(false)} />

      {(tab === 'auditados' || tab === 'acer') && (
        <div className="flex items-center gap-2 text-xs">
          <span className="opacity-60">Visão:</span>
          {[['nova', 'Regras (formato Usinas)'], ['antiga', 'Lista detalhada (anterior)']].map(([v, rot]) => (
            <button key={v} onClick={() => setEnergiaVisao(v)} className="px-2 py-1 rounded-md border"
              style={{ borderColor: energiaVisao === v ? '#7c6f9c' : 'var(--cpv2-border)', color: energiaVisao === v ? '#7c6f9c' : undefined,
                fontWeight: energiaVisao === v ? 600 : 400 }}>{rot}</button>
          ))}
        </div>
      )}
      {tab === 'agua' ? <AguaPanel admin={podeApontamentos} /> : tab === 'acer' ? (energiaVisao === 'nova' ? <EnergiaPanel key="acer" base="acer" admin={podeApontamentos} /> : <AcerPanel />)
        : tab === 'usinas' ? <UsinasPanel />
        : tab === 'auditados' && energiaVisao === 'nova' ? <EnergiaPanel key="energia" base="energia" admin={podeApontamentos} /> : (<>
      {/* Filtros do topo: Empresa (select, substitui as pills) + Ordenação (maiores apontamentos).
          As empresas vêm do backend em empresasDisponiveis (com contagem por status). */}
      <div className="flex gap-3 flex-wrap items-center text-xs">
        <label className="inline-flex items-center gap-1.5">
          <span className="opacity-70">Empresa:</span>
          <select
            className="cpv2-select"
            value={empresaSelecionada}
            onChange={(e) => setEmpresaSelecionada(e.target.value)}
          >
            <option value="todos">
              {FRC_MODE
                ? 'Selecione uma empresa…'
                : `Todas (${empresasDisponiveis.reduce((s, e) => s + Number(e.qtd || 0), 0)})`}
            </option>
            {empresasDisponiveis.map((e) => (
              <option key={e.cod_empresa} value={String(e.cod_empresa)}>
                {e.cod_empresa} — {e.nome}{(e.qtd !== '' && e.qtd != null) ? ` (${e.qtd})` : ''}
              </option>
            ))}
          </select>
        </label>
        <label className="inline-flex items-center gap-1.5">
          <span className="opacity-70">Ordenar:</span>
          <select
            className="cpv2-select"
            value={`${sort.col}:${sort.dir}`}
            onChange={(e) => {
              const [col, dir] = e.target.value.split(':');
              setSort({ col, dir });
            }}
          >
            <option value="id:desc">Mais recentes</option>
            <option value="ressarcimento:desc">Maiores apontamentos (R$)</option>
            <option value="desvio:desc">Maior desvio %</option>
            <option value="valor:desc">Maior valor da fatura</option>
          </select>
        </label>

        {/* Filtro por tipo de erro (F01/F02/F04/F05) */}
        <span className="inline-flex items-center gap-1.5">
          <span className="opacity-70">Erro:</span>
          {[
            { v: '', l: 'Todos', c: 'color-mix(in srgb, var(--fg) 55%, transparent)', nome: 'Todos os apontamentos' },
            { v: 'F01', l: 'F01', c: FICHA_COLORS.F01, nome: FICHA_DESCRICAO.F01.nome },
            { v: 'F02', l: 'F02', c: FICHA_COLORS.F02, nome: FICHA_DESCRICAO.F02.nome },
            { v: 'F04', l: 'F04', c: FICHA_COLORS.F04, nome: FICHA_DESCRICAO.F04.nome },
            { v: 'F05', l: 'F05', c: FICHA_COLORS.F05, nome: FICHA_DESCRICAO.F05.nome },
          ].map((o) => {
            const ativo = fichaSel === o.v;
            return (
              <button
                key={o.v || 'all'}
                onClick={() => setFichaSel(o.v)}
                title={o.nome}
                style={{
                  padding: '3px 10px', borderRadius: 999, fontWeight: 600, fontSize: 11.5,
                  background: ativo ? o.c : `color-mix(in srgb, ${o.c} 13%, transparent)`,
                  color: ativo ? '#fff' : o.c,
                  border: `1px solid color-mix(in srgb, ${o.c} 33%, transparent)`,
                }}
              >
                {o.l}
              </button>
            );
          })}
        </span>

        {/* Segmento — seleciona só um grupo (afeta tabela + KPIs) */}
        <label className="inline-flex items-center gap-1.5 pl-3 ml-1 border-l border-[var(--cpv2-border)]">
          <span className="opacity-70">Segmento:</span>
          <select className="cpv2-select" value={segmento} onChange={(e) => setSegmento(e.target.value)}>
            <option value="todos">Todos</option>
            <option value="demais">Demais (Grupo B convencional)</option>
            <option value="gd">GD</option>
            <option value="grupo_a">Grupo A</option>
            <option value="branca">Tarifa Branca</option>
            <option value="mercado_livre">Mercado Livre</option>
          </select>
        </label>

        {/* Agrupar por UC — colapsa os meses da mesma unidade em 1 linha */}
        {clientPag && (
          <label className="inline-flex items-center gap-1.5 pl-3 ml-1 border-l border-[var(--cpv2-border)]">
            <button type="button" onClick={() => setAgrupar((a) => !a)}
              title="Colapsar os vários meses apontados da mesma UC em uma linha só"
              className="px-2.5 py-1 rounded text-xs font-semibold border"
              style={{ borderColor: agrupar ? 'var(--cpv2-accent)' : 'var(--cpv2-border)', background: agrupar ? 'color-mix(in srgb, var(--cpv2-accent) 12%, transparent)' : 'transparent', color: agrupar ? 'var(--cpv2-accent)' : 'var(--cpv2-text)' }}>
              {agrupar ? '☑' : '☐'} Agrupar por UC
            </button>
          </label>
        )}
      </div>

      {/* Filtros */}
      <FiltrosBar
        filtros={filtros}
        setFiltros={setFiltros}
        ficha={ficha}
        setFicha={setFicha}
        fichaCounts={fichaCounts}
        mostrarFicha={false}
        frcMode={FRC_MODE}
      />

      {/* Cards resumo */}
      <div className="cpv2-kpis">
        <Card label="Faturas analisadas" value={(resumo.totalFaturasAnalisadas || 0).toLocaleString('pt-BR')} cor="var(--accent)"/>
        <Card label="UCs" value={(resumo.totalUCs || 0).toLocaleString('pt-BR')} cor="var(--accent)"/>
        <Card label={`Faturas (${tabAtual?.label})`} value={resumo.total} cor={tabAtual?.cor}/>
        <Card label="Valor total das faturas" value={fmtCurrency(resumo.valor)} />
        <Card label="Ressarcimento estimado" value={fmtCurrency(resumo.ress)} cor="var(--success)"/>
        {resumo.nCart > 0 && <Card label={`Já em carteira (${resumo.nCart} com processo)`} value={fmtCurrency(resumo.ressCart)} cor="var(--accent)"/>}
        {/* BI */}
        <Card label="Ticket médio" value={fmtCurrency(resumo.ticket)} cor="var(--success)"/>
        <Card label="Desvio % mediano" value={`${(resumo.desvioMedio || 0).toFixed(1)}%`} cor="var(--warning)"/>
        <Card
          label="Distribuição por ficha"
          value={
            <span style={{ fontSize: 13, fontWeight: 700, display: 'flex', flexWrap: 'wrap', gap: 8 }}>
              {Object.keys(resumo.fichas || {}).length
                ? Object.entries(resumo.fichas)
                    .sort((a, b) => b[1] - a[1])
                    .map(([k, v]) => (
                      <span key={k}>
                        {k}: <span style={{ color: 'var(--accent)' }}>{v}</span>
                      </span>
                    ))
                : '—'}
            </span>
          }
        />
      </div>

      {/* Legenda das cores das linhas (dourado = VERDADEIRO / azul = dentro da resolução) */}
      {(tab === 'auditados' || tab === 'inconclusivos') && (
        <div className="aud-legenda" role="note" aria-label="Legenda das cores">
          <span className="aud-legenda-item">
            <span className="aud-legenda-swatch aud-sw-ouro">★</span>
            <b>Dourado</b> — apontamento <b>VERDADEIRO</b> (ressarcimento real conferido no PDF; já virou requisição).
          </span>
          <span className="aud-legenda-item">
            <span className="aud-legenda-swatch aud-sw-azul">▲</span>
            <b>Azul</b> — <b>dentro da resolução</b> (regra dos 3 meses REN 1000: faturamento por média/não-lido ≤3 meses, ou sem média; não é apontamento — analista confere o cálculo).
          </span>
          <span className="aud-legenda-item aud-legenda-neutra">
            <span className="aud-legenda-swatch aud-sw-neutro" />
            Sem cor — demais apontamentos (ainda não classificados).
          </span>
        </div>
      )}

      {/* Tabela */}
      <div className="cpv2-tablewrap">
        {loading ? (
          <div className="p-8 text-center text-sm opacity-60">Carregando...</div>
        ) : error ? (
          <div className="p-8 text-center text-sm text-[var(--danger)]">{error}</div>
        ) : rows.length === 0 ? (
          <div className="p-8 text-center text-sm opacity-60">Nenhuma fatura encontrada com esses filtros.</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="cpv2-table">
              <thead>
                <tr>
                  <th className="px-2 py-2 text-right opacity-50" title="Índice de exibição">#</th>
                  <SortTh col="id"             align="left"   sort={sort} onClick={toggleSort}>ID</SortTh>
                  <SortTh col="uc"             align="left"   sort={sort} onClick={toggleSort}>UC</SortTh>
                  <SortTh col="cliente"        align="left"   sort={sort} onClick={toggleSort}>Cliente</SortTh>
                  <SortTh col="concessionaria" align="left"   sort={sort} onClick={toggleSort}>Concessionária</SortTh>
                  <SortTh col="mes"            align="left"   sort={sort} onClick={toggleSort}>Mês</SortTh>
                  <SortTh col="valor"          align="right"  sort={sort} onClick={toggleSort}>Valor</SortTh>
                  <SortTh col="desvio"         align="right"  sort={sort} onClick={toggleSort}>Desvio %</SortTh>
                  <th className="px-3 py-2 text-left">Fichas</th>
                  {tab === 'inconclusivos' && <th className="px-3 py-2 text-left" title="Por que o motor apontou (fila de triagem — verificar)">Motivo (triagem)</th>}
                  <th className="px-3 py-2 text-center">Processo</th>
                  <SortTh col="ressarcimento" align="right"  sort={sort} onClick={toggleSort}>Ressarc.</SortTh>
                </tr>
              </thead>
              <tbody>
                {pagedRows.map((r, _idx) => {
                  const d = getDecisao(r);
                  const fichas = d?.fichas_confirmadas ?? extractFichas(r.fichas_aplicadas);
                  const valor = Number(r.RS_Total_Fatura ?? r.valor ?? 0);
                  // Auditados: usa o ressarcimento canônico gravado (tabela
                  // FATURA_APONTAMENTOS_AUDITADOS) — mesmo valor do modal. Demais
                  // linhas: cálculo ao vivo (calcRessEstimado).
                  const ress = Number(r.ressarcimento_estimado) > 0 ? Number(r.ressarcimento_estimado) : calcRessEstimado(r);
                  const id = r.id;
                  const ucStr = String(r.UC ?? r.uc ?? '').trim();
                  const reqsUC = reqMap[ucStr] ?? [];
                  const temProcesso = reqsUC.length > 0;
                  const reqTooltip = reqsUC
                    .map(req => `#${req.id} · ${req.status}${req.etapa ? ` · ${req.etapa}` : ''}${req.ressarcimento_estimado ? ` · R$ ${Number(req.ressarcimento_estimado).toLocaleString('pt-BR', { minimumFractionDigits: 2 })}` : ''}`)
                    .join('\n');

                  // Sem realce de cor por severidade — linhas brancas (hover padrão).
                  // Rejeitada (local, sem reload): risco vermelho no meio da linha.
                  const rowStyle = r._rejeitado
                    ? { textDecoration: 'line-through', textDecorationColor: 'var(--danger)', textDecorationThickness: '2px', opacity: 0.55 }
                    : undefined;

                  // Linha DOURADA = VERDADEIRO (ressarcimento real conferido).
                  // Linha AZUL = DENTRO DA RESOLUÇÃO (regra dos 3 meses REN 1000) / sem média — não é apontamento.
                  // Laranja aposentado: só faria sentido p/ "parcelamento não cumprido", e não há mais nenhum (reqs removidas).
                  // Sinal vem de observacao_auditado (FATURA_APONTAMENTOS_AUDITADOS.observacao).
                  const _obsAud = String(r.observacao_auditado ?? '');
                  const isVerdadeiroAud = !r._rejeitado && /VERDADEIRO/i.test(_obsAud);
                  const isLaranjaAud = false;
                  const isAzulAud = !r._rejeitado && !isVerdadeiroAud && !isLaranjaAud && /(DENTRO DA RESOLU|SEM M[ÉE]DIA)/i.test(_obsAud);

                  return (
                    <Fragment key={`${r.fonte || 'fde'}-${id}`}>
                    <tr
                      className={`border-b border-[var(--cpv2-border)] hover:bg-[var(--cpv2-surface-2)] cursor-pointer ${isVerdadeiroAud ? 'aud-linha-ouro' : isLaranjaAud ? 'aud-linha-laranja' : isAzulAud ? 'aud-linha-azul' : ''}`}
                      style={rowStyle}
                      onClick={(e) => {
                        // não abre o modal se clicou em botão, link, select ou input
                        if (e.target.closest('button, a, select, input')) return;
                        setModalFatura(r);
                      }}>
                      <td className="px-2 py-2 text-right font-mono opacity-40 text-[11px]">{_idx + 1}</td>
                      <td className="px-3 py-2 font-mono text-[var(--accent)]">
                        <span className="inline-flex items-center gap-1">
                          <span className="text-[10px] opacity-50">🔍</span>
                          {id}
                        </span>
                      </td>
                      <td className="px-3 py-2 font-mono">
                        <span className="inline-flex items-center gap-1">
                          {ucStr}
                          {temProcesso && (
                            <button
                              title={`${reqsUC.length} processo(s) aberto(s):\n${reqTooltip}\n\nClique para ver em Requisições`}
                              onClick={(e) => { e.stopPropagation(); navigate('/Requisicoes'); }}
                              className="inline-flex items-center justify-center w-[15px] h-[15px] rounded-full text-[9px] font-bold leading-none flex-shrink-0"
                              style={{ color: 'var(--warning)', border: '1px solid color-mix(in srgb, var(--warning) 60%, transparent)', backgroundColor: 'color-mix(in srgb, var(--warning) 12%, transparent)' }}
                            >ⓘ</button>
                          )}
                        </span>
                      </td>
                      <td className="px-3 py-2 truncate max-w-[200px]" title={getNomeEmpresa(r)}>
                        {getNomeEmpresa(r)}
                      </td>
                      <td className="px-3 py-2">{r.Concessionaria ?? r.concessionaria ?? '—'}</td>
                      <td className="px-3 py-2 font-mono">
                        {r._grupoN > 1
                          ? <span title={`${r._grupoN} meses apontados nesta UC — abra para ver todos`}
                              className="px-2 py-0.5 rounded text-[11px] font-bold"
                              style={{ color: 'var(--danger)', background: 'color-mix(in srgb, var(--danger) 12%, transparent)', border: '1px solid color-mix(in srgb, var(--danger) 30%, transparent)' }}>
                              {r._grupoN} meses
                            </span>
                          : fmtMesRef(r.Mes_Ref ?? r.mes_ref)}
                      </td>
                      <td className="px-3 py-2 text-right">{fmtCurrency(valor)}</td>
                      <td className="px-3 py-2 text-right font-mono">
                        {(() => {
                          const dv = Number(r.desvio_pct_max ?? 0);
                          if (dv === 0) return <span className="opacity-30">—</span>;
                          let cls = 'opacity-70';
                          if (dv >= 80) cls = 'text-[var(--danger)] font-semibold';
                          else if (dv >= 30) cls = 'text-[var(--warning)] font-semibold';
                          else if (dv < 0) cls = 'text-[color-mix(in_srgb,var(--fg)_55%,transparent)]';
                          return <span className={cls}>{dv > 0 ? '+' : ''}{dv.toFixed(0)}%</span>;
                        })()}
                      </td>
                      <td className="px-3 py-2">
                        {r.fonte === 'sgeeasy' && (
                          <span title="Apontado no sgeeasy e ausente na FDE (Outlier)"
                            className="mr-1 px-1.5 rounded text-[10px] font-bold"
                            style={{ color: 'var(--danger)', border: '1px solid color-mix(in srgb, var(--danger) 33%, transparent)', background: 'color-mix(in srgb, var(--danger) 10%, transparent)' }}>
                            Outlier
                          </span>
                        )}
                        <FichasBadge fichas={fichas}/>
                        {(r.tem_parcelamento === true || Number(r.tem_parcelamento) === 1) && (
                          <span title="Tem parcelamento (Art.113) — sempre analisar"
                            className="ml-1 px-1 rounded text-[10px] font-bold cursor-help"
                            style={{ color: 'var(--danger)', border: '1px solid color-mix(in srgb, var(--danger) 33%, transparent)', background: 'color-mix(in srgb, var(--danger) 9%, transparent)' }}>
                            ⚠️Art.113
                          </span>
                        )}
                        {/* Badge "Adicionar observação do analista" removido a pedido — o analista age direto (Confirmar erro/Rejeitar), nada fica pendurado. */}
                      </td>
                      {tab === 'inconclusivos' && (
                        <td className="px-3 py-2 text-[11px] opacity-80 max-w-[280px]" title={r.triagem_explicacao || ''}>
                          {r.triagem_explicacao ? r.triagem_explicacao : <span className="opacity-30">—</span>}
                        </td>
                      )}
                      <td className="px-3 py-2 text-center">
                        <CelulaProcesso carteira={carteira} uc={ucStr} mes={r.Mes_Ref ?? r.mes_referencia} />
                      </td>
                      <td className="px-3 py-2 text-right text-[var(--success)]" title={r._grupoN > 1 ? `Soma dos ${r._grupoN} meses da UC` : ''}>
                        {fmtCurrency(r._grupoN > 1 ? r._grupoRess : ress)}
                      </td>
                    </tr>
                    </Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Paginação (Anterior / Próxima), estilo Controle de Processos */}
      {sortedRows.length > 0 && (
        <div className="cpv2-pager">
          <button
            type="button"
            className="cpv2-btn cpv2-btn--sm"
            disabled={pageSafe <= 1}
            onClick={() => setPage((x) => Math.max(1, x - 1))}
          >
            ← Anterior
          </button>
          <span className="cpv2-pager__info">
            Página {pageSafe} de {totalPaginasLocal} · exibindo {pagedRows.length} de {totalGlobal.toLocaleString('pt-BR')} caso(s)
            {loading ? ' · carregando…' : ''}
          </span>
          <button
            type="button"
            className="cpv2-btn cpv2-btn--sm"
            disabled={loading || pageSafe >= totalPaginasLocal}
            onClick={irProxima}
          >
            Próxima →
          </button>
        </div>
      )}
      </>)}
      </main>

      {/* Menu de ações */}
      {menuRow && (
        <AcoesMenu row={menuRow} anchor={menuAnchor} onClose={() => setMenuRow(null)} onAction={handleAction}/>
      )}

      {/* Modais */}
      {modalIA && (
        <AnaliseIAModal row={modalIA} onClose={() => setModalIA(null)} onReprocessed={() => reload()}/>
      )}
      {modalReq && (
        <CriarRequisicaoModal row={modalReq} onClose={() => setModalReq(null)} onCreated={() => reload()}/>
      )}
      {drawerHist && (
        <HistoricoDrawer uc={drawerHist} onClose={() => setDrawerHist(null)}/>
      )}
      {/* ⭐ Modal "fatura montada" — aberto ao clicar numa linha de apontamento */}
      {modalFatura && (
        <ModalFaturaMontada row={modalFatura} onClose={() => { setModalFatura(null); if (idParam) navigate('/analise-desvio'); }} onRejeitado={(idRej) => setRows(prev => prev.map(x => String(x.id) === String(idRej ?? modalFatura?.id) ? { ...x, _rejeitado: true } : x))} onEncaminhar={(r) => setEncaminhar(r)}
          apontamentosUC={(() => {
            const key = (x) => String(x?.UC ?? x?.uc ?? '').trim();
            const k = key(modalFatura);
            return k ? rows.filter(x => key(x) === k && !x._rejeitado) : [modalFatura];
          })()}
          onSwitchFatura={(r) => setModalFatura(r)}/>
      )}
      {encaminhar && <EncaminharPopup row={encaminhar} onClose={() => setEncaminhar(null)} navigate={navigate} />}

      {/* Confirmação de rejeição (lixeira) */}
      {confirmReject && (() => {
        // ⭐ Verifica se já existe requisição/processo aberto para essa UC
        const ucRej = String(confirmReject.UC ?? confirmReject.uc ?? '').trim();
        const mesRej = String(confirmReject.Mes_Ref ?? confirmReject.mes_ref ?? '').trim();
        const reqsExistentes = reqMap[ucRej] ?? [];
        const temProcessoNoPeriodo = reqsExistentes.some(req => {
          // Confronta por mês_referencia ou período sobreposto
          const reqMes = String(req.mes_referencia ?? req.mes_ref ?? '').trim();
          if (reqMes && mesRej && reqMes === mesRej) return true;
          // Fallback: qualquer processo aberto na UC
          return req.status && req.status.toLowerCase() !== 'concluido' && req.status.toLowerCase() !== 'cancelado';
        });
        const qtdProcessos = reqsExistentes.length;

        return (
        <div
          className="fixed inset-0 z-[9999] flex items-center justify-center bg-black/60"
          onClick={() => !rejecting && setConfirmReject(null)}
        >
          <div
            className="w-full max-w-md bg-[var(--cpv2-surface-2)] rounded-xl shadow-2xl border border-[color-mix(in_srgb,var(--danger)_50%,transparent)]"
            onClick={e => e.stopPropagation()}
          >
            <div className="px-5 py-3 border-b border-[var(--cpv2-border)] flex items-center gap-2">
              <span className="text-xl">🗑️</span>
              <div>
                <div className="font-bold text-sm">Rejeitar fatura</div>
                <div className="text-xs opacity-60">decisao_final será alterada para REFUTADO</div>
              </div>
            </div>
            <div className="px-5 py-4 text-sm space-y-2">
              {/* ⭐ Flag de processo existente no período */}
              {temProcessoNoPeriodo && (
                <div className="rounded-md border border-[color-mix(in_srgb,var(--warning)_50%,transparent)] bg-[color-mix(in_srgb,var(--warning)_10%,transparent)] p-3">
                  <div className="flex items-start gap-2">
                    <span className="text-base">⚠️</span>
                    <div className="flex-1 space-y-1">
                      <div className="font-bold text-xs text-[var(--warning)]">
                        Já existe processo aberto para esta UC no período!
                      </div>
                      <div className="text-[11px] opacity-80 space-y-0.5">
                        {reqsExistentes.slice(0, 5).map(req => (
                          <div key={req.id} className="font-mono">
                            #{req.id} · {req.status}{req.etapa ? ` · ${req.etapa}` : ''}
                            {req.mes_referencia && ` · ${fmtMesRef(req.mes_referencia)}`}
                            {req.ressarcimento_estimado && ` · R$ ${Number(req.ressarcimento_estimado).toLocaleString('pt-BR', { minimumFractionDigits: 2 })}`}
                          </div>
                        ))}
                        {qtdProcessos > 5 && <div className="opacity-60">+ {qtdProcessos - 5} outros…</div>}
                      </div>
                      <div className="text-[10px] opacity-60 pt-1">
                        Verifique se a rejeição é mesmo necessária — pode duplicar trabalho ou bloquear pleito em andamento.
                      </div>
                    </div>
                  </div>
                </div>
              )}
              {!temProcessoNoPeriodo && qtdProcessos > 0 && (
                <div className="rounded-md border border-[color-mix(in_srgb,var(--accent)_30%,transparent)] bg-[color-mix(in_srgb,var(--accent)_5%,transparent)] p-2.5">
                  <div className="text-[11px] text-[var(--accent)]">
                    ℹ️ UC tem {qtdProcessos} processo(s) anteriores (concluídos/outros períodos)
                  </div>
                </div>
              )}

              <div>Tem certeza que quer rejeitar a fatura abaixo?</div>
              <div className="rounded bg-[var(--cpv2-surface)] p-3 text-xs font-mono space-y-1">
                <div>ID: <span className="text-[var(--accent)]">{confirmReject.id}</span></div>
                <div>UC: <span className="text-[var(--accent)]">{confirmReject.UC ?? confirmReject.uc}</span></div>
                <div>Mês: {fmtMesRef(confirmReject.Mes_Ref ?? confirmReject.mes_ref)}</div>
                <div>Valor: {fmtCurrency(Number(confirmReject.RS_Total_Fatura ?? 0))}</div>
              </div>
              <div className="text-[11px] opacity-60 pt-1">
                A fatura sairá da aba <b>Aprovados</b> e aparecerá em <b>Rejeitados</b>.
                A justificativa humana será atualizada automaticamente.
              </div>
            </div>
            <div className="px-5 py-3 border-t border-[var(--cpv2-border)] flex justify-end gap-2">
              <button
                onClick={() => setConfirmReject(null)}
                disabled={rejecting}
                className="px-3 py-1.5 text-xs rounded bg-[var(--cpv2-surface)] hover:bg-[var(--cpv2-surface-2)]"
              >Cancelar</button>
              <button
                onClick={doRejeitar}
                disabled={rejecting}
                className={`px-3 py-1.5 text-xs rounded text-white font-semibold disabled:opacity-50 ${
                  temProcessoNoPeriodo ? 'bg-[var(--warning)] hover:bg-[color-mix(in_srgb,var(--warning)_85%,black)]' : 'bg-[var(--danger)] hover:bg-[color-mix(in_srgb,var(--danger)_85%,black)]'
                }`}
              >
                {rejecting ? 'Rejeitando…' : temProcessoNoPeriodo ? '⚠️ Rejeitar mesmo assim' : 'Confirmar rejeição'}
              </button>
            </div>
          </div>
        </div>
        );
      })()}
    </div>
  );
}
