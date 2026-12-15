// src/App.jsx — clean, UTF-8, routes and menus fixed
import React, { useEffect, useState, useRef, lazy, Suspense } from 'react';
import {
  BrowserRouter as Router,
  Routes,
  Route,
  NavLink,
  Navigate,
  useNavigate,
  useLocation,
} from 'react-router-dom';

import { useAuth } from './context/AuthContext.jsx';
import { ThemeProvider, useTheme } from './context/ThemeContext.jsx';
import './theme.css';

import {
  LogOut,
  FilePlus,
  BarChart3,
  Archive,
  FileText,
  Workflow,
  ShieldCheck,
  Inbox,
  Mail as MailIcon,
  AlarmClock,
  FilePenLine,
  PlusCircle,
  History,
  Home,
  CalendarClock,
  Receipt,
  ChevronRight,
  LayoutDashboard,
  TrendingUp,
  Settings2,
  CalendarDays,
  Sparkles,
  Repeat,
  Landmark,
  MessageCircle,
  Server,
  FileSpreadsheet,
  Sun,
  Moon,
} from 'lucide-react';

import FeedbackModal from './components/FeedbackModal.jsx';
import Toast from './components/Toast.jsx';
import WelcomeBriefingModal, { shouldShowWelcomeModal } from './components/WelcomeBriefingModal.jsx';
const HomePage = lazy(() => import('./pages/Home.jsx'));
import CommandPaletteHost from './components/CommandPaletteHost.jsx';
import PageContainer from './components/PageContainer.jsx';

// Components
import AlertasVencimentoModal from './components/AlertasVencimentoModal.jsx';
import AlertCalendarModal from './components/AlertCalendarModal.jsx';
import AlertTicker from './components/AlertTicker.jsx';
import AvisosBell from './components/AvisosBell.jsx';
import GlobalNewProcessNotifier from './components/GlobalNewProcessNotifier.jsx';
import FloatingEmailComposer from './components/FloatingEmailComposer.jsx';
import { SureMark } from './components/SureLogo.jsx';
import GlobalChatWidget from './components/GlobalChatWidget.jsx';
import InformativoModal from './components/InformativoModal.jsx';
import apiClient from './services/apiClient.js';
import { configurarEnvio, descarregar } from './lib/tempoTela.js';

// Tempo de carga das telas (lib/tempoTela.js): envia em lote e, ao sair da aba do navegador, manda o que faltou.
configurarEnvio((medicoes) => apiClient.post('/api/v1/tempos-telas', { medicoes }));
if (typeof document !== 'undefined') {
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') descarregar(); });
}
import { EmailComposeProvider } from './context/EmailComposeContext.jsx';

// Pages
import Login from './pages/LoginPage.jsx';
import Register from './pages/Register.jsx';
// Páginas pesadas em lazy — cada uma vira um chunk separado, carregado sob demanda.
// Corta o bundle inicial (recharts/xlsx/etc só baixam quando a página é aberta).
const GestaoRequisicoes = lazy(() => import('./pages/GestaoRequisicoes.jsx'));
const ControleProcessosV2 = lazy(() => import('./pages/ControleProcessosV2.jsx'));
const ProcessoDetalhePage = lazy(() => import('./pages/ProcessoDetalhePage.jsx'));
const Relatorios = lazy(() => import('./pages/Relatorios.jsx'));
const RelatoriosLista = lazy(() => import('./pages/RelatoriosLista.jsx'));
const CaixaDeEmail = lazy(() => import('./pages/CaixaDeEmail.jsx'));
const AnaliseDesvio = lazy(() => import('./pages/AnaliseDesvio.jsx'));
const Usinas = lazy(() => import('./pages/Usinas.jsx'));

// Botão de alternância de tema (sap ⇄ preto) na barra superior.
function ThemeToggle() {
  const { theme, toggleTheme } = useTheme();
  const preto = theme === 'preto';
  return (
    <button
      type="button"
      onClick={toggleTheme}
      className="top-nav-link"
      title={preto ? 'Tema claro' : 'Tema preto'}
      aria-label={preto ? 'Mudar para tema claro' : 'Mudar para tema preto'}
    >
      {preto ? <Sun className="top-nav-icon" /> : <Moon className="top-nav-icon" />}
    </button>
  );
}
const Regras = lazy(() => import('./pages/Regras.jsx'));
const Auditoria = lazy(() => import('./pages/Auditoria.jsx'));
const HomeGestorAdmin = lazy(() => import('./pages/HomeGestorAdmin.jsx'));
const Solicitacoes = lazy(() => import('./pages/Solicitacoes.jsx'));
const Prazos = lazy(() => import('./pages/Prazos.jsx'));
const Requisicoes = lazy(() => import('./pages/Requisicoes.jsx'));
const Historico = lazy(() => import('./pages/HistoricoFixed.jsx'));
const AdminFeedbacks = lazy(() => import('./pages/AdminFeedbacks.jsx'));
const AdminRotinas = lazy(() => import('./pages/AdminRotinas.jsx'));
const ProtocolosAneel = lazy(() => import('./pages/ProtocolosAneel.jsx'));
const WhatsappEmpresa = lazy(() => import('./pages/WhatsappEmpresa.jsx'));
const TarefasSistema = lazy(() => import('./pages/TarefasSistema.jsx'));
// AdminEditor aposentado (removido do menu) — rota /admin/editor redireciona p/ Home
const Backlog = lazy(() => import('./pages/Backlog.jsx'));
const MinhaConta = lazy(() => import('./pages/MinhaConta.jsx'));
const RequisicaoForm = lazy(() => import('./pages/RequisicaoForm.jsx'));
const ChatRequisicao = lazy(() => import('./pages/ChatRequisicao.jsx'));
const AssistentePage = lazy(() => import('./pages/AssistentePage.jsx'));
const OcrLote = lazy(() => import('./pages/OcrLote.jsx'));
const ConsultaClaro = lazy(() => import('./pages/ConsultaClaro.jsx'));

// Alerts SSE
import { getUnreadCount, connectAlertasSSE } from './services/alertaService.js';
import { sendFeedback } from './services/feedbackService.js';
import { getMailMessages } from './services/mailService';

// Corrige strings que chegaram como UTF-8 lido como latin1 (ex.: "RequisiÃ§ão" -> "Requisição")
const fixMojibake = (v) => {
  if (v == null) return '';
  const s = String(v);
  // Heurística simples: se não tem sinais típicos, não mexe
  if (!/[ÃÂ]/.test(s)) return s;

  try {
    // Converte "caracteres latin1" em bytes e decodifica como utf-8
    const bytes = Uint8Array.from([...s].map((ch) => ch.charCodeAt(0) & 0xff));
    // TextDecoder existe na maioria dos browsers modernos
    return new TextDecoder('utf-8', { fatal: false }).decode(bytes);
  } catch {
    // Fallback (legado)
    try {
      return decodeURIComponent(escape(s));
    } catch {
      return s;
    }
  }
};

function MailLinkMinimizedBar({ visible, onRestore }) {
  if (!visible) return null;
  return (
    <button
      type="button"
      onClick={onRestore}
      className="fixed left-4 bottom-4 z-50 bg-[var(--panel)]/90 border border-[color-mix(in_srgb,var(--warning)_70%,transparent)] shadow-lg rounded-xl px-4 py-3 flex items-center gap-3"
      title="Continuar anexar ao processo"
    >
      <div className="h-9 w-9 rounded-lg bg-[var(--muted)]/30 flex items-center justify-center border panel-border">
        <Inbox className="w-4 h-4" />
      </div>
      <div className="text-left">
        <div className="text-sm font-semibold">Anexar ao processo</div>
        <div className="text-[11px] opacity-70">Clique para continuar</div>
      </div>
    </button>
  );
}

function TopNav({ role, unread, mailUnread, onOpenAlertCalendar, onLogout, user }) {
  const [moreOpen, setMoreOpen] = useState(false);
  const navigate = useNavigate();
  const baseItems = [
    { to: '/prazos', label: 'Prazos', Icon: CalendarClock },
    { to: '/novo', label: 'Nova Requisição', Icon: FilePlus },
    { to: '/Requisicoes', label: 'Requisições', Icon: Inbox },
    { to: '/processos', label: 'Controle de Processos', Icon: LayoutDashboard },
    { to: '/backlog', label: 'Backlog', Icon: Archive },
    { to: '/auditoria', label: 'Processos (gestão)', Icon: ShieldCheck },
    { to: '/analise-desvio', label: 'Auditoria de Faturas', Icon: TrendingUp },
    { to: '/usinas', label: 'Usinas', Icon: Sun },
    { to: '/regras', label: 'Regras', Icon: Settings2 },
    { to: '/relatorios', label: 'Relatórios', Icon: FileSpreadsheet },
    { to: '/dashboard', label: 'Métricas', Icon: BarChart3, adminOnly: true },
    { to: '/historico', label: 'Histórico', Icon: History, adminOnly: true },
    { to: '/tarefas-sistema', label: 'Tarefas do sistema', Icon: Server, adminOnly: true },
    { to: '/rotinas', label: 'Rotinas', Icon: Repeat },
    { to: '/protocolos-aneel', label: 'Protocolos ANEEL', Icon: Landmark },
    { to: '/whatsapp', label: 'WhatsApp', Icon: MessageCircle },
  ];
  const adminItems = []; // Admin Editor removido do menu (feature aposentada)
  // Solicitante: menu enxuto — o Assistente (consulta tudo pelo chat e repassa ao
  // cliente) e a abertura de requisição. Os itens de gestão ficam ocultos.
  const solicitanteItems = [
    { to: '/', label: 'Assistente', Icon: Sparkles },
    { to: '/novo', label: 'Abrir nova requisição', Icon: FilePlus },
  ];
  const items = role === 'solicitante'
    ? solicitanteItems
    : role === 'admin' ? baseItems.concat(adminItems) : baseItems.filter((i) => !i.adminOnly);
  const visibleItems = items.slice(0, 8);
  const moreItems = items.slice(8);

  return (
    <header className="top-nav">
      <div className="top-nav-inner">
        <button
          type="button"
          className="top-nav-brand"
          onClick={() => navigate('/')}
          title="Ir para a tela inicial"
          style={{
            background: 'transparent', border: 'none', cursor: 'pointer',
            display: 'inline-flex', alignItems: 'center', gap: 8, padding: 0, color: 'var(--fg)',
          }}
        >
          {/* marca vetorial embutida (antes era /icone_sure.svg, que não ia no build e quebrava) */}
          <SureMark size={28} glow={false} />
          <span style={{ fontFamily: "'Space Grotesk', 'Inter', sans-serif", fontWeight: 700, letterSpacing: '0.14em', lineHeight: 1 }}>SURE</span>
        </button>
        <nav className="top-nav-links">
          <div className="top-nav-links-scroll">
            {visibleItems.map((item) => (
              <NavLink
                key={item.to}
                to={item.to}
                className={({ isActive }) => `top-nav-link ${isActive ? 'is-active' : ''}`}
                title={item.label}
              >
                <item.Icon className="top-nav-icon" />
                <span className="top-nav-text">{item.label}</span>
                {Number(item.badge) > 0 && <span className="top-nav-badge">{item.badge}</span>}
              </NavLink>
            ))}
            {null}
          </div>
          {moreItems.length > 0 && (
            <div className="top-nav-more">
              <button
                type="button"
                className="top-nav-link"
                onClick={(e) => {
                  e.preventDefault();
                  setMoreOpen((v) => !v);
                }}
                title="Mais"
              >
                <span className="top-nav-text">Mais</span>
                <ChevronRight className={`top-nav-icon transition ${moreOpen ? 'rotate-90' : ''}`} />
              </button>
              {moreOpen && (
                <div className="top-nav-more-menu">
                  {moreItems.map((item) => (
                    <NavLink
                      key={item.to}
                      to={item.to}
                      className="flex items-center gap-2 px-3 py-2 rounded-md hover:bg-[var(--hover)] text-sm"
                      onClick={() => setMoreOpen(false)}
                    >
                      <item.Icon className="h-4 w-4" />
                      <span>{item.label}</span>
                      {Number(item.badge) > 0 && <span className="top-nav-badge ml-auto">{item.badge}</span>}
                    </NavLink>
                  ))}
                </div>
              )}
            </div>
          )}
        </nav>
        <div className="top-nav-actions">
          <ThemeToggle />
          {role !== 'solicitante' && <AvisosBell />}
          {(role === 'admin' || role === 'gestor') && (
            <>
              <button
                type="button"
                onClick={onOpenAlertCalendar}
                className="top-nav-link top-nav-alert relative"
                title="Calendário de alertas"
                aria-label="Calendário de alertas"
              >
                <CalendarDays className="top-nav-icon" />
              </button>
              <button
                type="button"
                onClick={() => navigate('/caixa-de-email')}
                className="top-nav-link top-nav-alert relative"
                title="Caixa de Email"
                aria-label="Caixa de Email"
              >
                <MailIcon className="top-nav-icon" />
              </button>
            </>
          )}
          {user && (
            <button
              type="button"
              onClick={() => navigate('/conta')}
              className="top-nav-link"
              title="Minha conta: autenticador (código de 6 dígitos) e acesso"
              aria-label="Minha conta"
              style={{ maxWidth: 220 }}
            >
              <span className="top-nav-text" style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                {user.nome || user.email}
              </span>
            </button>
          )}
          <button type="button" onClick={onLogout} className="top-nav-link top-nav-logout">
            <LogOut className="top-nav-icon" />
            <span className="top-nav-text">Sair</span>
          </button>
        </div>
      </div>
    </header>
  );
}

function App() {
  const { user, logout, sessionExpired, clearSessionExpired, remainingSeconds, sessionWarning } = useAuth();
  const role = String(user?.tipo_conta || '').trim().toLowerCase();
  const isSolicitante = role === 'solicitante';
  const solicitanteAllowed = (key) => {
    const allowed = new Set(['inicio', 'novo', 'backlog', 'auditoria']);
    return allowed.has(key);
  };
  const solicitanteClass = (key) =>
    isSolicitante && solicitanteAllowed(key) ? 'text-[var(--accent-3)]' : '';

  const formatRemaining = (sec) => {
    if (sec == null) return '';
    const s = Math.max(0, Number(sec) || 0);
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    const r = s % 60;
    if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`;
    return `${m}:${String(r).padStart(2, '0')}`;
  };

  // Alerts state
  const [unread, setUnread] = useState(0);
  const [openGestorVenc, setOpenGestorVenc] = useState(false);
  const [openAlertCalendar, setOpenAlertCalendar] = useState(false);
  const [openFeedback, setOpenFeedback] = useState(false);
  const [toast, setToast] = useState({ open: false, type: 'info', text: '', position: 'bottom-right' });

  // Welcome briefing modal — DESATIVADO a pedido (não exibir no login).
  // Componente/import mantidos p/ reativar depois: restaurar o setWelcomeOpen(true) abaixo.
  const [welcomeOpen, setWelcomeOpen] = useState(false);
  // (gatilho removido — antes abria via shouldShowWelcomeModal(user) no login do gestor)

  // Mail polling
  const [mailUnread, setMailUnread] = useState(0);
  const lastMailUnreadRef = useRef(0);
  const mailTimerRef = useRef(null);
  const mailPollRef = useRef(null);

  useEffect(() => {
    if (!toast.open) return;
    const id = setTimeout(() => {
      setToast((t) => ({ ...t, open: false }));
    }, 500);
    return () => clearTimeout(id);
  }, [toast.open]);

  const gestorVencShownRef = useRef(false);
  const esRef = useRef(null);
  const timerRef = useRef(null);

  useEffect(() => {
    // cleanup on logout
    if (!user) {
      setUnread(0);
      setMailUnread(0);
      lastMailUnreadRef.current = 0;
      if (mailTimerRef.current) clearInterval(mailTimerRef.current);
      try {
        esRef.current?.close();
      } catch {}
      if (timerRef.current) clearInterval(timerRef.current);
      setOpenGestorVenc(false);
      return;
    }

    (async () => setUnread(await getUnreadCount()))();

    const es = connectAlertasSSE();
    esRef.current = es;

    es.addEventListener('alerta_boot', async (ev) => {
      try {
        const data = JSON.parse(ev.data || '{}');
        if (typeof data.unread === 'number') setUnread(data.unread);
      } catch {}
    });

    es.addEventListener('alerta_novo', (ev) => {
      setUnread((u) => (Number.isFinite(u) ? u + 1 : 1));
      window.dispatchEvent(new Event('avisos:changed'));
      try {
        const data = JSON.parse(ev.data || '{}');
        if (data?.payload?.aviso) {
          setToast({ open: true, type: 'info', text: data.payload.mensagem || 'Novo aviso' });
          return;
        }
        const uc = data?.payload?.uc || data?.uc;
        const cliente = fixMojibake(data?.payload?.cliente || data?.cliente);
        const msg =
          uc || cliente
            ? `Nova requisição pendente${uc ? ' — UC ' + uc : ''}${cliente ? ' — ' + cliente : ''}`
            : 'Nova requisição pendente';
        setToast({ open: true, type: 'info', text: msg });
      } catch {
        setToast({ open: true, type: 'info', text: 'Nova requisição pendente' });
      }
    });

    es.addEventListener('requisicao_nova', (ev) => {
      // evento destinado ao criador; aviso amigável
      try {
        const data = JSON.parse(ev.data || '{}');
        const id = data?.processo_id || data?.id;
        setToast({
          open: true,
          type: 'success',
          text: `Requisição criada${id ? ' — #' + id : ''}`,
        });
      } catch {
        setToast({ open: true, type: 'success', text: 'Requisição criada' });
      }
    });

    es.addEventListener('alerta_unread', async (ev) => {
      try {
        const data = JSON.parse(ev.data || '{}');
        if (typeof data.unread === 'number') setUnread(data.unread);
      } catch {}
    });

    es.addEventListener('alerta_lido', async () => {
      window.dispatchEvent(new Event('avisos:changed'));
      setUnread(await getUnreadCount());
    });

    // Canal unificado do backend para eventos de alerta (payload JSON possui {type, payload})
    es.addEventListener('alerta', (ev) => {
      try {
        const data = JSON.parse(ev.data || '{}');
        switch (data.type) {
          case 'alerta_unread': {
            const n = Number(data?.payload?.unread || 0);
            if (Number.isFinite(n)) setUnread(n);
            break;
          }
          case 'alerta_novo': {
            setUnread((u) => (Number.isFinite(u) ? u + 1 : 1));
            window.dispatchEvent(new Event('avisos:changed'));
            if (data?.payload?.aviso) {
              setToast({ open: true, type: 'info', text: data.payload.mensagem || 'Novo aviso' });
              break;
            }
            const uc = data?.payload?.uc;
            const cliente = fixMojibake(data?.payload?.cliente);
            const msg =
              uc || cliente
                ? `Nova requisição pendente${uc ? ' — UC ' + uc : ''}${cliente ? ' — ' + cliente : ''}`
                : 'Nova requisição pendente';
            setToast({ open: true, type: 'info', text: msg });
            break;
          }
          case 'alerta_lido': {
            window.dispatchEvent(new Event('avisos:changed'));
            (async () => setUnread(await getUnreadCount()))();
            break;
          }
          default:
            break;
        }
      } catch {}
    });

    // fallback polling se o SSE fechar
    timerRef.current = setInterval(async () => {
      if (es.readyState === EventSource.CLOSED) setUnread(await getUnreadCount());
    }, 30000);

    return () => {
      try {
        es.close();
      } catch {}
      esRef.current = null;
      if (timerRef.current) clearInterval(timerRef.current);
    };
  }, [user]);

  useEffect(() => {
    if (!user) return;
    if (role !== 'admin' && role !== 'gestor') return;
    let stopped = false;

    const poll = async () => {
      try {
        const inboxId = localStorage.getItem('mail_inbox_folder_id');
        if (!inboxId) return;

        const list = await getMailMessages({ folderId: inboxId, limit: 50 });
        if (stopped) return;

        let groupByThread = false;
        try {
          const raw = localStorage.getItem('mail_layout_v1');
          if (raw) {
            const parsed = JSON.parse(raw);
            if (typeof parsed?.groupByThread === 'boolean') groupByThread = parsed.groupByThread;
          }
        } catch {}

        const unreadCount = (() => {
          if (!Array.isArray(list)) return 0;
          const unread = list.filter((m) => !m.is_read_local);
          if (!groupByThread) return unread.length;

          const seen = new Set();
          const normalizeSubject = (s) =>
            String(s || '')
              .replace(/^\s*(re|fw|fwd)\s*:\s*/gi, '')
              .trim()
              .toLowerCase();

          for (const m of unread) {
            const key = m.thread_id || normalizeSubject(m.subject) || m.id;
            if (key) seen.add(key);
          }
          return seen.size;
        })();
        setMailUnread(unreadCount);

        if (unreadCount > lastMailUnreadRef.current) {
          const newest = Array.isArray(list)
            ? list.find((m) => !m.is_read_local) || list[0]
            : null;

          const from = fixMojibake(newest?.from_name || newest?.from_email || 'remetente');
          const subject = fixMojibake(newest?.subject || 'Sem assunto');

          setToast({
            open: true,
            type: 'info',
            text: `Novo e-mail de ${from}: ${subject}`,
            position: 'center',
          });
        }

        lastMailUnreadRef.current = unreadCount;
      } catch {
        // ignore polling errors
      }
    };

    mailPollRef.current = poll;
    poll();
    mailTimerRef.current = setInterval(poll, 60000);

    const onUnreadRefresh = () => {
      if (mailPollRef.current) mailPollRef.current();
    };
    const onUnreadSet = (ev) => {
      const count = Number(ev?.detail?.count ?? 0);
      if (Number.isNaN(count)) return;
      setMailUnread(count);
      lastMailUnreadRef.current = count;
    };
    window.addEventListener('mail-unread-refresh', onUnreadRefresh);
    window.addEventListener('mail-unread-set', onUnreadSet);

    return () => {
      stopped = true;
      if (mailTimerRef.current) clearInterval(mailTimerRef.current);
      window.removeEventListener('mail-unread-refresh', onUnreadRefresh);
      window.removeEventListener('mail-unread-set', onUnreadSet);
    };
  }, [user, role]);

  // Abre alertas de vencimento para gestor uma vez por sessão
  useEffect(() => {
    if (!user) return;
    if (String(user.tipo_conta).toLowerCase() === 'gestor' && !gestorVencShownRef.current) {
      gestorVencShownRef.current = true;
      setOpenGestorVenc(true);
    }
  }, [user]);

  // Sidebars
  const [sidebarOpen, setSidebarOpen] = useState(false);

  const AdminSidebar = () => (
    <div className="sidebar-hoverzone sticky top-0 shrink-0">
      <aside
        className={`sidebar-collapsible p-4 border-r h-auto min-h-[125vh] flex flex-col ${
          sidebarOpen ? 'is-open' : ''
        }`}
        style={{
          background: 'var(--menu-bg)',
          borderColor: 'var(--menu-border)',
          color: 'var(--menu-fg)',
        }}
      >
      <div className="relative flex flex-col h-full">
        <button
          type="button"
          className="sidebar-handle"
          onClick={() => setSidebarOpen((v) => !v)}
          aria-label={sidebarOpen ? 'Recolher menu' : 'Expandir menu'}
          title={sidebarOpen ? 'Recolher menu' : 'Expandir menu'}
        >
          <ChevronRight className="sidebar-handle-icon" size={16} />
        </button>
        <div className="mb-6 px-2 flex flex-col items-center">
          <img
            src="/icone_sure.svg"
            alt="SURE — Sistema Unificado de Ressarcimento"
            className="sidebar-brand-logo"
            style={{ width: '40px', height: '40px', objectFit: 'contain', flexShrink: 0 }}
          />
        </div>

        {/* ORDEM: Início, Nova Requisição, Requisições, Processos, Backlog, resto */}
        <nav className="space-y-1 flex-1 overflow-auto">
          {/* 0) Início */}
          <NavLink
            to="/"
            className={({ isActive }) =>
              `w-full flex items-center gap-3 px-3 py-2 rounded-md transition-colors ${
                isActive
                  ? 'bg-[var(--menu-hover)] text-[var(--menu-fg)]'
                  : 'hover:bg-[var(--menu-hover)]'
              }`
            }
            title="Início"
          >
            <Home className="sidebar-icon" strokeWidth={1.8} />
            <span className={`text-sm font-medium sidebar-label ${solicitanteClass('inicio')}`}>Início</span>
          </NavLink>

          {/* 1) Nova Requisição */}
          <NavLink
            to="/novo"
            className={({ isActive }) =>
              `w-full flex items-center gap-3 px-3 py-2 rounded-md transition-colors ${
                isActive
                  ? 'bg-[var(--menu-hover)] text-[var(--menu-fg)]'
                  : 'hover:bg-[var(--menu-hover)]'
              }`
            }
            title="Nova Requisição"
          >
            <FilePlus className="sidebar-icon" strokeWidth={1.6} />
            <span className={`text-sm font-medium sidebar-label ${solicitanteClass('novo')}`}>Nova Requisição</span>
          </NavLink>

          {/* 2) Requisições */}
          <NavLink
            to="/Requisicoes"
            className={({ isActive }) =>
              `w-full flex items-center gap-3 px-3 py-2 rounded-md ${
                isActive
                  ? 'bg-[var(--menu-hover)] text-[var(--menu-fg)]'
                  : 'hover:bg-[var(--menu-hover)]'
              }`
            }
            title="Requisições"
          >
            <FileText className="w-5 h-5" strokeWidth={1.25} />
            <span className={`text-sm font-medium sidebar-label ${solicitanteClass('requisicoes')}`}>Requisições</span>
          </NavLink>

          {/* 3) Gerenciar Processos */}
          <NavLink
            to="/processos"
            className={({ isActive }) =>
              `w-full flex items-center gap-3 px-3 py-2 rounded-md ${
                isActive
                  ? 'bg-[var(--menu-hover)] text-[var(--menu-fg)]'
                  : 'hover:bg-[var(--menu-hover)]'
              }`
            }
            title="Gerenciar Processos"
          >
            <LayoutDashboard className="w-5 h-5" strokeWidth={1.25} />
            <span className={`text-sm font-medium sidebar-label ${solicitanteClass('processos')}`}>Gerenciar Processos</span>
          </NavLink>

          {/* 4) Backlog */}
          <NavLink
            to="/backlog"
            className={({ isActive }) =>
              `w-full flex items-center gap-3 px-3 py-2 rounded-md ${
                isActive
                  ? 'bg-[var(--menu-hover)] text-[var(--menu-fg)]'
                  : 'hover:bg-[var(--menu-hover)]'
              }`
            }
            title="Backlog"
          >
            <Archive className="w-5 h-5" strokeWidth={1.25} />
            <span className={`text-sm font-medium sidebar-label ${solicitanteClass('backlog')}`}>Backlog</span>
          </NavLink>

          {null}

          <NavLink
            to="/auditoria"
            className={({ isActive }) =>
              `w-full flex items-center gap-3 px-3 py-2 rounded-md ${
                isActive
                  ? 'bg-[var(--menu-hover)] text-[var(--menu-fg)]'
                  : 'hover:bg-[var(--menu-hover)]'
              }`
            }
            title="Processos (gestão)"
          >
            <ShieldCheck className="w-5 h-5" strokeWidth={1.25} />
            <span className={`text-sm font-medium sidebar-label ${solicitanteClass('auditoria')}`}>Processos (gestão)</span>
          </NavLink>

          <NavLink
            to="/analise-desvio"
            className={({ isActive }) =>
              `w-full flex items-center gap-3 px-3 py-2 rounded-md ${
                isActive
                  ? 'bg-[var(--menu-hover)] text-[var(--menu-fg)]'
                  : 'hover:bg-[var(--menu-hover)]'
              }`
            }
            title="Auditoria de Faturas"
          >
            <TrendingUp className="w-5 h-5" strokeWidth={1.25} />
            <span className={`text-sm font-medium sidebar-label ${solicitanteClass('analise')}`}>Auditoria de Faturas</span>
          </NavLink>

          <NavLink
            to="/usinas"
            className={({ isActive }) =>
              `w-full flex items-center gap-3 px-3 py-2 rounded-md ${
                isActive
                  ? 'bg-[var(--menu-hover)] text-[var(--menu-fg)]'
                  : 'hover:bg-[var(--menu-hover)]'
              }`
            }
            title="Usinas"
          >
            <Sun className="w-5 h-5" strokeWidth={1.25} />
            <span className="text-sm font-medium sidebar-label">Usinas</span>
          </NavLink>

          {role === 'admin' && (
            <NavLink
              to="/historico"
              className={({ isActive }) =>
                `w-full flex items-center gap-3 px-3 py-2 rounded-md ${
                  isActive
                    ? 'bg-[var(--menu-hover)] text-[var(--menu-fg)]'
                    : 'hover:bg-[var(--menu-hover)]'
                }`
              }
              title="Histórico"
            >
              <History className="sidebar-icon" strokeWidth={1.25} />
              <span className={`text-sm font-medium sidebar-label ${solicitanteClass('historico')}`}>Histórico</span>
            </NavLink>
          )}

          {role === 'admin' && (
            <NavLink
              to="/tarefas-sistema"
              className={({ isActive }) =>
                `w-full flex items-center gap-3 px-3 py-2 rounded-md ${
                  isActive
                    ? 'bg-[var(--menu-hover)] text-[var(--menu-fg)]'
                    : 'hover:bg-[var(--menu-hover)]'
                }`
              }
              title="Tarefas do sistema"
            >
              <Server className="sidebar-icon" strokeWidth={1.25} />
              <span className="text-sm font-medium sidebar-label">Tarefas do sistema</span>
            </NavLink>
          )}

          {role !== 'solicitante' && (
            <NavLink
              to="/rotinas"
              className={({ isActive }) =>
                `w-full flex items-center gap-3 px-3 py-2 rounded-md ${
                  isActive
                    ? 'bg-[var(--menu-hover)] text-[var(--menu-fg)]'
                    : 'hover:bg-[var(--menu-hover)]'
                }`
              }
              title="Rotinas"
            >
              <Repeat className="sidebar-icon" strokeWidth={1.25} />
              <span className="text-sm font-medium sidebar-label">Rotinas</span>
            </NavLink>
          )}

          {role !== 'solicitante' && (
            <NavLink
              to="/protocolos-aneel"
              className={({ isActive }) =>
                `w-full flex items-center gap-3 px-3 py-2 rounded-md ${
                  isActive
                    ? 'bg-[var(--menu-hover)] text-[var(--menu-fg)]'
                    : 'hover:bg-[var(--menu-hover)]'
                }`
              }
              title="Protocolos ANEEL"
            >
              <Landmark className="sidebar-icon" strokeWidth={1.25} />
              <span className="text-sm font-medium sidebar-label">Protocolos ANEEL</span>
            </NavLink>
          )}

          {role !== 'solicitante' && (
            <NavLink
              to="/whatsapp"
              className={({ isActive }) =>
                `w-full flex items-center gap-3 px-3 py-2 rounded-md ${
                  isActive
                    ? 'bg-[var(--menu-hover)] text-[var(--menu-fg)]'
                    : 'hover:bg-[var(--menu-hover)]'
                }`
              }
              title="WhatsApp"
            >
              <MessageCircle className="sidebar-icon" strokeWidth={1.25} />
              <span className="text-sm font-medium sidebar-label">WhatsApp</span>
            </NavLink>
          )}

          {role === 'admin' && (
            <NavLink
              to="/dashboard"
              className={({ isActive }) =>
                `w-full flex items-center gap-3 px-3 py-2 rounded-md ${
                  isActive
                    ? 'bg-[var(--menu-hover)] text-[var(--menu-fg)]'
                    : 'hover:bg-[var(--menu-hover)]'
                }`
              }
              title="Métricas"
            >
              <BarChart3 className="sidebar-icon" strokeWidth={1.25} />
              <span className={`text-sm font-medium sidebar-label ${solicitanteClass('metricas')}`}>Métricas</span>
            </NavLink>
          )}

        </nav>

        <div className="mt-auto space-y-2">
          {remainingSeconds != null && (
            <div className="text-[11px] opacity-70 text-center mb-1">
              Tempo restante: {formatRemaining(remainingSeconds)}
            </div>
          )}
          <button
            onClick={logout}
            className="w-full px-4 py-3 rounded-md hover:bg-[var(--menu-hover)] flex items-center justify-center gap-2"
          >
            <LogOut className="sidebar-icon sidebar-icon-logout" />
            <span className="text-xs sidebar-label">Sair</span>
          </button>
          <div className="text-[10px] opacity-60 text-center">v1.0.0</div>
        </div>
      </div>
      </aside>
    </div>
  );

  const CompactSidebar = () => (
    <div className="sidebar-hoverzone sticky top-0 shrink-0">
      <aside
        className={`sidebar-collapsible p-3 border-r h-auto min-h-[125vh] flex flex-col ${
          sidebarOpen ? 'is-open' : ''
        }`}
        style={{
          background: 'var(--menu-bg)',
          borderColor: 'var(--menu-border)',
          color: 'var(--menu-fg)',
        }}
      >
      <div className="relative flex flex-col h-full">
        <button
          type="button"
          className="sidebar-handle"
          onClick={() => setSidebarOpen((v) => !v)}
          aria-label={sidebarOpen ? 'Recolher menu' : 'Expandir menu'}
          title={sidebarOpen ? 'Recolher menu' : 'Expandir menu'}
        >
          <ChevronRight className="sidebar-handle-icon" size={16} />
        </button>
        <div className="mb-6 px-2 flex flex-col items-center">
          <img
            src="/icone_sure.svg"
            alt="SURE — Sistema Unificado de Ressarcimento"
            className="sidebar-brand-logo"
            style={{ width: '40px', height: '40px', objectFit: 'contain', flexShrink: 0 }}
          />
        </div>

        {/* ORDEM: Início, Nova Requisição, Requisições, Processos, Backlog, resto */}
        <nav className="space-y-1 flex-1 overflow-auto">
          <NavLink
            to="/"
            className={({ isActive }) =>
              `w-full flex items-center gap-3 px-3 py-2 rounded-md transition-colors ${
                isActive
                  ? 'bg-[var(--menu-hover)] text-[var(--menu-fg)]'
                  : 'hover:bg-[var(--menu-hover)]'
              }`
            }
            title="Início"
          >
            <Home className="sidebar-icon shrink-0" strokeWidth={1.8} />
            <span className={`text-sm font-medium sidebar-label ${solicitanteClass('inicio')}`}>Início</span>
          </NavLink>

          <NavLink
            to="/novo"
            className={({ isActive }) =>
              `w-full flex items-center gap-3 px-3 py-2 rounded-md transition-colors ${
                isActive
                  ? 'bg-[var(--menu-hover)] text-[var(--menu-fg)]'
                  : 'hover:bg-[var(--menu-hover)]'
              }`
            }
            title="Nova Requisição"
          >
            <FilePlus className="sidebar-icon shrink-0" strokeWidth={1.25} />
            <span className={`text-sm font-medium sidebar-label ${solicitanteClass('novo')}`}>Nova Requisição</span>
          </NavLink>

          <NavLink
            to="/Requisicoes"
            className={({ isActive }) =>
              `w-full flex items-center gap-3 px-3 py-2 rounded-md ${
                isActive
                  ? 'bg-[var(--menu-hover)] text-[var(--menu-fg)]'
                  : 'hover:bg-[var(--menu-hover)]'
              }`
            }
            title="Requisições"
          >
            <FileText className="sidebar-icon shrink-0" strokeWidth={1.25} />
            <span className={`text-sm font-medium sidebar-label ${solicitanteClass('requisicoes')}`}>Requisições</span>
          </NavLink>

          <NavLink
            to="/processos"
            className={({ isActive }) =>
              `w-full flex items-center gap-3 px-3 py-2 rounded-md ${
                isActive
                  ? 'bg-[var(--menu-hover)] text-[var(--menu-fg)]'
                  : 'hover:bg-[var(--menu-hover)]'
              }`
            }
            title="Gerenciar Processos"
          >
            <LayoutDashboard className="sidebar-icon shrink-0" strokeWidth={1.25} />
            <span className={`text-sm font-medium sidebar-label ${solicitanteClass('processos')}`}>Gerenciar Processos</span>
          </NavLink>

          <NavLink
            to="/backlog"
            className={({ isActive }) =>
              `w-full flex items-center gap-3 px-3 py-2 rounded-md ${
                isActive
                  ? 'bg-[var(--menu-hover)] text-[var(--menu-fg)]'
                  : 'hover:bg-[var(--menu-hover)]'
              }`
            }
            title="Backlog"
          >
            <Archive className="sidebar-icon shrink-0" strokeWidth={1.25} />
            <span className={`text-sm font-medium sidebar-label ${solicitanteClass('backlog')}`}>Backlog</span>
          </NavLink>

          {null}

          {role === 'admin' && (
            <NavLink
              to="/historico"
              className={({ isActive }) =>
                `w-full flex items-center gap-3 px-3 py-2 rounded-md ${
                  isActive
                    ? 'bg-[var(--menu-hover)] text-[var(--menu-fg)]'
                    : 'hover:bg-[var(--menu-hover)]'
                }`
              }
              title="Histórico"
            >
              <History className="sidebar-icon shrink-0" strokeWidth={1.25} />
              <span className={`text-sm font-medium sidebar-label ${solicitanteClass('historico')}`}>Histórico</span>
            </NavLink>
          )}

          {role === 'admin' && (
            <NavLink
              to="/tarefas-sistema"
              className={({ isActive }) =>
                `w-full flex items-center gap-3 px-3 py-2 rounded-md ${
                  isActive
                    ? 'bg-[var(--menu-hover)] text-[var(--menu-fg)]'
                    : 'hover:bg-[var(--menu-hover)]'
                }`
              }
              title="Tarefas do sistema"
            >
              <Server className="sidebar-icon shrink-0" strokeWidth={1.25} />
              <span className="text-sm font-medium sidebar-label">Tarefas do sistema</span>
            </NavLink>
          )}

          {role !== 'solicitante' && (
            <NavLink
              to="/rotinas"
              className={({ isActive }) =>
                `w-full flex items-center gap-3 px-3 py-2 rounded-md ${
                  isActive
                    ? 'bg-[var(--menu-hover)] text-[var(--menu-fg)]'
                    : 'hover:bg-[var(--menu-hover)]'
                }`
              }
              title="Rotinas"
            >
              <Repeat className="sidebar-icon" strokeWidth={1.25} />
              <span className="text-sm font-medium sidebar-label">Rotinas</span>
            </NavLink>
          )}

          {role !== 'solicitante' && (
            <NavLink
              to="/protocolos-aneel"
              className={({ isActive }) =>
                `w-full flex items-center gap-3 px-3 py-2 rounded-md ${
                  isActive
                    ? 'bg-[var(--menu-hover)] text-[var(--menu-fg)]'
                    : 'hover:bg-[var(--menu-hover)]'
                }`
              }
              title="Protocolos ANEEL"
            >
              <Landmark className="sidebar-icon" strokeWidth={1.25} />
              <span className="text-sm font-medium sidebar-label">Protocolos ANEEL</span>
            </NavLink>
          )}

          {role !== 'solicitante' && (
            <NavLink
              to="/whatsapp"
              className={({ isActive }) =>
                `w-full flex items-center gap-3 px-3 py-2 rounded-md ${
                  isActive
                    ? 'bg-[var(--menu-hover)] text-[var(--menu-fg)]'
                    : 'hover:bg-[var(--menu-hover)]'
                }`
              }
              title="WhatsApp"
            >
              <MessageCircle className="sidebar-icon" strokeWidth={1.25} />
              <span className="text-sm font-medium sidebar-label">WhatsApp</span>
            </NavLink>
          )}

          {role === 'admin' && (
            <NavLink
              to="/dashboard"
              className={({ isActive }) =>
                `w-full flex items-center gap-3 px-3 py-2 rounded-md ${
                  isActive
                    ? 'bg-[var(--menu-hover)] text-[var(--menu-fg)]'
                    : 'hover:bg-[var(--menu-hover)]'
                }`
              }
              title="Métricas"
            >
              <BarChart3 className="sidebar-icon shrink-0" strokeWidth={1.25} />
              <span className={`text-sm font-medium sidebar-label ${solicitanteClass('metricas')}`}>Métricas</span>
            </NavLink>
          )}

          <NavLink
            to="/auditoria"
            className={({ isActive }) =>
              `w-full flex items-center gap-3 px-3 py-2 rounded-md ${
                isActive
                  ? 'bg-[var(--menu-hover)] text-[var(--menu-fg)]'
                  : 'hover:bg-[var(--menu-hover)]'
              }`
            }
            title="Processos (gestão)"
          >
            <ShieldCheck className="sidebar-icon shrink-0" strokeWidth={1.25} />
            <span className={`text-sm font-medium sidebar-label ${solicitanteClass('auditoria')}`}>Processos (gestão)</span>
          </NavLink>

          <NavLink
            to="/analise-desvio"
            className={({ isActive }) =>
              `w-full flex items-center gap-3 px-3 py-2 rounded-md ${
                isActive
                  ? 'bg-[var(--menu-hover)] text-[var(--menu-fg)]'
                  : 'hover:bg-[var(--menu-hover)]'
              }`
            }
            title="Auditoria de Faturas"
          >
            <TrendingUp className="sidebar-icon shrink-0" strokeWidth={1.25} />
            <span className={`text-sm font-medium sidebar-label ${solicitanteClass('analise')}`}>Auditoria de Faturas</span>
          </NavLink>

          <NavLink
            to="/usinas"
            className={({ isActive }) =>
              `w-full flex items-center gap-3 px-3 py-2 rounded-md ${
                isActive
                  ? 'bg-[var(--menu-hover)] text-[var(--menu-fg)]'
                  : 'hover:bg-[var(--menu-hover)]'
              }`
            }
            title="Usinas"
          >
            <Sun className="sidebar-icon shrink-0" strokeWidth={1.25} />
            <span className="text-sm font-medium sidebar-label">Usinas</span>
          </NavLink>
        </nav>

        <div className="mt-auto space-y-2">
          {remainingSeconds != null && (
            <div className="text-[11px] opacity-70 text-center mb-1">
              Tempo restante: {formatRemaining(remainingSeconds)}
            </div>
          )}
          <button
            onClick={logout}
            className="w-full px-4 py-3 rounded-md hover:bg-[var(--menu-hover)] flex items-center justify-center gap-2"
          >
            <LogOut className="sidebar-icon sidebar-icon-logout" />
            <span className="text-xs sidebar-label">Sair</span>
          </button>
          <div className="text-[10px] opacity-60 text-center">v1.0.0</div>
        </div>
      </div>
      </aside>
    </div>
  );

  // TopNav is a separate component (defined above) to keep its state stable.

  return (
    <ThemeProvider>
      <EmailComposeProvider>
      <Router>
        <RouteKeeper user={user} />
        <div className="flex min-h-screen themed-surface flex-col">
          {user && (
            <TopNav
              role={role}
              unread={unread}
              mailUnread={mailUnread}
              onOpenAlertCalendar={() => setOpenAlertCalendar(true)}
              onLogout={logout}
              user={user}
            />
          )}

          {user && (role === 'gestor' || role === 'admin') && <AlertTicker />}

          <main className="flex-1 min-w-0 pt-16">
            <PageContainer>
              <MailLinkMinimizedBarHost />
              <Suspense fallback={<div style={{ padding: 32, fontSize: 13, opacity: 0.6 }}>Carregando…</div>}>
              <Routes>
                {!user && (
                  <>
                    <Route path="/login" element={<Login />} />
                    <Route path="/register" element={<Register />} />
                    <Route path="*" element={<Navigate to="/login" replace />} />
                  </>
                )}

                {user && (
                  <>
                    <Route
                      path="/"
                      element={
                        role === 'gestor' || role === 'admin' ? (
                          <HomePage />
                        ) : (
                          <AssistentePage />
                        )
                      }
                    />
                    <Route path="/prazos" element={<Prazos />} />
                    <Route path="/solicitacoes" element={<Solicitacoes />} />
                    <Route path="/backlog" element={<Backlog />} />
                    <Route path="/novo" element={<RequisicaoForm />} />
                    <Route path="/conta" element={<MinhaConta />} />

                    {role === 'gestor' || role === 'admin' ? (
                      <>
                        <Route path="/Requisicoes" element={<Requisicoes />} />
                        <Route path="/gestao" element={<GestaoRequisicoes />} />
                        {/* Controle de Processos — banco refatorado (db_ressarcimento_v2). */}
                        {/* /controle-processos-v2 mantida como alias durante transição. */}
                        <Route path="/processos" element={<ControleProcessosV2 />} />
                        <Route path="/processos/:id" element={<ProcessoDetalhePage />} />
                        <Route path="/controle-processos-v2" element={<ControleProcessosV2 />} />
                        <Route path="/controle-processos-v2/:id" element={<ProcessoDetalhePage />} />
                        <Route path="/analise-desvio" element={<AnaliseDesvio />} />
                        <Route path="/usinas" element={<Usinas />} />
                        <Route path="/ocr-lote" element={<OcrLote />} />
                        <Route path="/analise-desvio/:id" element={<AnaliseDesvio />} />
                        <Route path="/regras" element={<Regras />} />
                        <Route path="/claro" element={<ConsultaClaro />} />
                        <Route path="/caixa-de-email" element={<CaixaDeEmail />} />
                        <Route path="/rotinas" element={<AdminRotinas />} />
                        <Route path="/protocolos-aneel" element={<ProtocolosAneel />} />
                        <Route path="/whatsapp" element={<WhatsappEmpresa />} />
                        <Route path="/relatorios" element={<RelatoriosLista />} />

                        {role === 'admin' ? (
                          <>
                            <Route path="/historico" element={<Historico />} />
                            <Route path="/tarefas-sistema" element={<TarefasSistema />} />
                            <Route path="/dashboard" element={<Relatorios />} />
                            {/* Preferred admin feedbacks route */}
                            <Route path="/adminfeedbacks" element={<AdminFeedbacks />} />
                            {/* Alias to maintain compatibility */}
                            <Route path="/admin/feedbacks" element={<AdminFeedbacks />} />
                            {/* Admin Editor aposentado — redireciona p/ Home */}
                            <Route path="/admin/editor" element={<Navigate to="/" replace />} />
                            <Route path="/admin/planilha" element={<Navigate to="/processos" replace />} />
                          </>
                        ) : (
                          <>
                            {/* Gestor não tem acesso — redireciona para a Home */}
                            <Route path="/historico" element={<Navigate to="/" replace />} />
                            <Route path="/tarefas-sistema" element={<Navigate to="/" replace />} />
                            <Route path="/dashboard" element={<Navigate to="/" replace />} />
                            <Route path="/admin/editor" element={<Navigate to="/" replace />} />
                          </>
                        )}
                      </>
                    ) : (
                      <>
                        <Route path="/gestao" element={<Navigate to="/" replace />} />
                        <Route path="/processos" element={<Navigate to="/" replace />} />
                        <Route path="/processos/:id" element={<Navigate to="/" replace />} />
                        <Route path="/analise-desvio" element={<Navigate to="/" replace />} />
                        <Route path="/usinas" element={<Navigate to="/" replace />} />
                        <Route path="/analise-desvio/:id" element={<Navigate to="/" replace />} />
                        <Route path="/caixa-de-email" element={<Navigate to="/" replace />} />
                      </>
                    )}

                    <Route path="/auditoria" element={<Auditoria />} />
                    <Route path="/login" element={<Navigate to="/" replace />} />
                    <Route path="*" element={<Navigate to="/" replace />} />
                  </>
                )}
              </Routes>
              </Suspense>
            </PageContainer>

            {/* Modal de boas-vindas (gestor only) */}
            {welcomeOpen && (
              <WelcomeBriefingModal user={user} onClose={() => setWelcomeOpen(false)} />
            )}

            {/* Modal de feedback */}
            <FeedbackModal
              open={openFeedback}
              onClose={() => setOpenFeedback(false)}
              onSubmit={async (msg) => {
                try {
                  await sendFeedback(msg);
                  setOpenFeedback(false);
                  setToast({
                    open: true,
                    type: 'success',
                    text: 'Feedback enviado com sucesso!',
                  });
                } catch (e) {
                  setToast({
                    open: true,
                    type: 'error',
                    text: 'Falha ao enviar feedback.',
                  });
                }
              }}
            />
          </main>
        </div>

        {/* Global Modals */}
        <GlobalNewProcessNotifier />
        <AlertasVencimentoModal
          open={openGestorVenc}
          onClose={() => setOpenGestorVenc(false)}
        />
        <AlertCalendarModal
          open={openAlertCalendar}
          onClose={() => setOpenAlertCalendar(false)}
        />
        <CommandPaletteHost />
        <FloatingEmailComposer />
        {user && <GlobalChatWidget />}
        {user && <InformativoModal user={user} />}

        {/* Aviso prévio de expiração: aparece quando faltam <= 120s. Toast no canto inferior direito. */}
        {user && sessionWarning && !sessionExpired && (
          <div
            className="fixed bottom-4 right-4 z-[9999] flex items-start gap-3 px-4 py-3 shadow-lg border"
            style={{
              background: 'color-mix(in srgb, var(--warning) 12%, var(--card))',
              color: 'var(--fg)',
              borderColor: 'var(--warning)',
              borderRadius: 10,
              maxWidth: 360,
              fontFamily: 'system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif',
            }}
            role="alert"
          >
            <div style={{ fontSize: 20, lineHeight: 1 }}>⏱</div>
            <div style={{ flex: 1, fontSize: 13 }}>
              <div style={{ fontWeight: 700, marginBottom: 2 }}>
                Sua sessão expira em {formatRemaining(remainingSeconds)}
              </div>
              <div style={{ opacity: 0.85, marginBottom: 8 }}>
                Salve qualquer alteração pendente e faça login novamente pra continuar.
              </div>
              <button
                type="button"
                onClick={logout}
                style={{
                  background: 'var(--warning)',
                  color: '#fff',
                  border: 'none',
                  padding: '5px 10px',
                  borderRadius: 6,
                  fontSize: 12,
                  fontWeight: 600,
                  cursor: 'pointer',
                }}
              >
                Sair e fazer login
              </button>
            </div>
          </div>
        )}

        {sessionExpired && (
          <div className="fixed inset-0 z-[10000] flex items-center justify-center bg-black/60 backdrop-blur-sm p-4">
            <div
              className="w-full max-w-md border"
              style={{
                background: 'var(--card)',
                color: 'var(--fg)',
                borderColor: 'var(--border)',
                borderRadius: 6,
                boxShadow: '0 10px 30px rgba(0,0,0,0.25)',
                fontFamily: 'system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Oxygen, Ubuntu, sans-serif',
              }}
            >
              <div
                style={{
                  padding: '10px 12px',
                  borderBottom: '1px solid var(--border)',
                  fontWeight: 600,
                  background: 'linear-gradient(var(--card), var(--panel))',
                }}
              >
                Sessão expirada
              </div>
              <div style={{ padding: '16px 12px', fontSize: 14, lineHeight: 1.4 }}>
                Seu tempo de login expirou. Faça login novamente para continuar.
              </div>
              <div
                style={{
                  padding: '12px',
                  display: 'flex',
                  justifyContent: 'flex-end',
                  gap: 8,
                  borderTop: '1px solid var(--border)',
                  background: 'var(--panel)',
                }}
              >
                <button
                  type="button"
                  onClick={() => {
                    clearSessionExpired();
                    window.location.href = '/login';
                  }}
                  style={{
                    minWidth: 88,
                    padding: '6px 14px',
                    border: '1px solid var(--accent)',
                    borderRadius: 4,
                    background: 'var(--gradient-primary)',
                    color: '#fff',
                    cursor: 'pointer',
                    fontSize: 13,
                  }}
                >
                  Ok
                </button>
              </div>
            </div>
          </div>
        )}

        <Toast
          open={toast.open}
          type={toast.type}
          message={toast.text}
          position={toast.position || 'bottom-right'}
          onClose={() =>
            setToast((t) => ({
              ...t,
              open: false,
            }))
          }
        />
      </Router>
      </EmailComposeProvider>
    </ThemeProvider>
  );
}

function MailLinkMinimizedBarHost() {
  const [visible, setVisible] = useState(false);
  const navigate = useNavigate();

  useEffect(() => {
    try {
      setVisible(localStorage.getItem('mail_link_minimized') === '1');
    } catch {
      setVisible(false);
    }

    const handler = (e) => {
      const minimized = e?.detail?.minimized;
      if (typeof minimized === 'boolean') setVisible(minimized);
      else {
        try {
          setVisible(localStorage.getItem('mail_link_minimized') === '1');
        } catch {
          setVisible(false);
        }
      }
    };

    window.addEventListener('mail-link-minimized', handler);
    window.addEventListener('storage', handler);

    return () => {
      window.removeEventListener('mail-link-minimized', handler);
      window.removeEventListener('storage', handler);
    };
  }, []);

  if (!visible) return null;

  return (
    <MailLinkMinimizedBar
      visible={visible}
      onRestore={() => {
        try {
          localStorage.setItem('mail_link_restore', '1');
          localStorage.removeItem('mail_link_minimized');
          window.dispatchEvent(
            new CustomEvent('mail-link-minimized', { detail: { minimized: false } })
          );
        } catch {
          // ignore
        }
        navigate('/caixa-de-email');
      }}
    />
  );
}

export default App;

// Persist last route while logged + restore once per session after login/reload
function RouteKeeper({ user }) {
  const location = useLocation();
  const navigate = useNavigate();

  // Persist last non-root route
  useEffect(() => {
    if (!user) return;

    const path = location.pathname + (location.search || '');
    const isAuth = path === '/login' || path === '/register';
    const isRoot = path === '/';

    if (!isRoot && !isAuth) {
      try {
        localStorage.setItem('lastRoute', path);
      } catch {}
    }
  }, [user, location.pathname, location.search]);

  // Restore last route ONLY ONCE per session (prevents loop when clicking "Início")
  useEffect(() => {
    if (!user) {
      try {
        sessionStorage.removeItem('restoredLastRoute');
      } catch {}
      return;
    }

    const isRoot = location.pathname === '/';
    if (!isRoot) return;

    let already = false;
    try {
      already = sessionStorage.getItem('restoredLastRoute') === '1';
    } catch {}

    if (already) return;

    let last = null;
    try {
      last = localStorage.getItem('lastRoute');
    } catch {}

    try {
      sessionStorage.setItem('restoredLastRoute', '1');
    } catch {}

    if (last && last !== '/' && last !== '/login' && last !== '/register') {
      navigate(last, { replace: true });
    }
  }, [user, location.pathname, navigate]);

  return null;
}
