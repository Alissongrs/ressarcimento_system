// src/pages/analiseDesvio/comum.js

/* ────────────────────────────────────────────────────────────────────────────
   Constantes
   ──────────────────────────────────────────────────────────────────────────── */

export const FICHAS = [
  { id: 'f01', label: 'F01', nome: 'Divergência de Fórmula',        endpoint: '/api/v1/faturas/ficha/01', cor: 'var(--accent)' },
  { id: 'f02', label: 'F02', nome: 'Desvio de Média',               endpoint: '/api/v1/faturas/ficha/02', cor: 'var(--success)' },
  // F03 (Acúmulo) removida 08/06/2026 — gerava ~94% de falsos positivos.
  { id: 'f04', label: 'F04', nome: 'Troca de Medidor',              endpoint: '/api/v1/faturas/ficha/04', cor: '#7c6f9c' },
  { id: 'f05', label: 'F05', nome: 'Quebra de Leitura',             endpoint: '/api/v1/faturas/ficha/05', cor: 'var(--danger)' },
  { id: 'f06', label: 'F06', nome: 'Ausência de Leituras',          endpoint: '/api/v1/faturas/ficha/06', cor: 'var(--accent-2)' },
  { id: 'f07', label: 'F07', nome: 'Rollover de Medidor',           endpoint: '/api/v1/faturas/ficha/07', cor: '#7c6f9c' },
  { id: 'f08', label: 'F08', nome: 'Troca sem Zeramento',           endpoint: '/api/v1/faturas/ficha/08', cor: 'var(--accent-3)' },
  { id: 'f09', label: 'F09', nome: 'Leitura Estimada',              endpoint: '/api/v1/faturas/ficha/09', cor: '#9c4f6e' },
  { id: 'f10', label: 'F10', nome: 'Tarifa Incorreta',              endpoint: '/api/v1/faturas/ficha/10', cor: 'var(--success)' },
  { id: 'f11', label: 'F11', nome: 'Demanda Contratada',            endpoint: '/api/v1/faturas/ficha/11', cor: 'var(--accent)' },
  { id: 'f12', label: 'F12', nome: 'Ausência de Medição',            endpoint: '/api/v1/faturas/ficha/12', cor: 'var(--accent-3)' },
  { id: 'f13', label: 'F13', nome: 'Consumo Zero com Demanda/Rea.', endpoint: '/api/v1/faturas/ficha/13', cor: 'var(--accent-3)' },
  { id: 'f14', label: 'F14', nome: 'Outros Erros IA',               endpoint: '/api/v1/faturas/ficha/14', cor: 'color-mix(in srgb, var(--fg) 55%, transparent)' },
];

export const FICHA_COLORS = {
  F01: 'var(--accent)', F02: 'var(--success)', F03: 'var(--accent-3)', F04: '#7c6f9c', F05: 'var(--danger)',
  F06: 'var(--accent-2)', F07: '#7c6f9c', F08: 'var(--accent-3)', F09: '#9c4f6e', F10: 'var(--success)',
  F11: 'var(--accent)', F12: 'var(--accent-3)', F13: 'var(--accent-3)', F14: 'color-mix(in srgb, var(--fg) 55%, transparent)',
};

export const FICHA_DESCRICAO = {
  F01: { nome: 'Divergência de Fórmula',
         desc: 'Cálculo (LeitAtu − LeitAnt) × Constante não fecha com o kWh faturado.' },
  F02: { nome: 'Desvio de Média',
         desc: 'Consumo do mês difere significativamente (≥100%) da média histórica da UC.' },
  F03: { nome: 'Acúmulo de Consumo',
         desc: 'Consumo concentrado em um mês após período com leituras zero ou estimadas.' },
  F04: { nome: 'Troca de Medidor',
         desc: 'Medidor substituído sem zeramento adequado da leitura ou cobrança duplicada.' },
  F05: { nome: 'Quebra de Leitura',
         desc: 'Leitura atual menor que a anterior (rollover ou erro) sem ajuste.' },
  F06: { nome: 'Ausência de Leituras',
         desc: 'Mês sem leitura registrada — fatura emitida com estimativa.' },
  F07: { nome: 'Rollover de Medidor',
         desc: 'Medidor virou de capacidade (ex: 99999 → 00000) sem tratamento.' },
  F08: { nome: 'Troca sem Zeramento',
         desc: 'Substituição do medidor sem reset, gerando consumo fantasma.' },
  F09: { nome: 'Leitura Estimada',
         desc: 'Leitura calculada por estimativa (não real) cobrada como real.' },
  F10: { nome: 'Tarifa Incorreta',
         desc: 'Tarifa aplicada não corresponde à modalidade/grupo/subgrupo da UC.' },
  F11: { nome: 'Demanda Contratada',
         desc: 'Cobrança de demanda divergente do contrato ou ultrapassagem indevida.' },
  F12: { nome: 'Ausência de Medição',
         desc: 'Fatura sem identificação do medidor (campo NroMedidor vazio) com consumo significativo.' },
  F13: { nome: 'Consumo Zero com Demanda/Reativo',
         desc: 'Consumo ativo zero mas com demanda ou reativo — incoerência técnica.' },
  F14: { nome: 'Outros Erros IA',
         desc: 'Anomalia identificada pela IA que não se encaixa nas categorias F01-F13.' },
};

export const SEVERITY_COLORS = { 5: 'var(--danger)', 4: 'color-mix(in srgb, var(--warning) 50%, var(--danger) 50%)', 3: 'var(--warning)', 2: 'var(--success)', 1: 'var(--accent)' };

export const SEVERITY_LABELS = { 5: 'Urgente', 4: 'Crítico', 3: 'Alto', 2: 'Médio', 1: 'Baixo' };

// Fallback de razão social por Cod_Empresa (quando o backend não retorna cliente).
// Fonte oficial: Tab_Empresas (Rz_Social) — esse mapa é cache local.
export const EMPRESA_NOME = {
  4:   'VIA S.A.',
  14:  'REZEK',
  32:  'VULCABRAS',
  33:  'MOINHO DO PIAUI LTDA',
  69:  'KAZOLY ECOLOGICA LTDA',
  70:  'GRANTRIGO (PRÉVIA)',
  80:  'TECNO INDUSTRIA E COMERCIO DE COMPUTADORES LTDA',
  120: 'VITALLIS CENTRO MEDICO',
  135: 'VTAL REDE NEUTRA DE TELECOMUNICACOES S.A.',
  144: 'GGF AGRO LTDA',
  145: 'NAZARIA',
  154: 'COYOTE ALIMENTACAO LTDA',
  176: 'REAL ALIMENTOS LTDA',
  180: 'MACSO IND COM LTDA',
  181: 'ITARAI METALURGICA LTDA',
  183: 'LEGIAO DA BOA VONTADE',
  189: 'HOSPITAL ISRAELITA ALBERT EINSTEIN',
  191: 'AGENCIA VIP AIR ENERGY ADVISOR',
  199: 'BP BUNGE',
  202: 'NUTRISAVOUR COMERCIO DE ALIMENTOS LTDA',
  203: 'AB BRASIL INDL E COM DE ALIMENTOS LTDA',
  204: 'ACOTEMPERA TRATAMENTO TERMICO LTDA',
  205: 'ALUMINIO FUJI LTDA',
  206: 'AUTOMEC COMERCIAL LTDA',
  209: 'PANIFICADORA PIVETTA LTDA (SANTA ROSALIA)',
  210: 'OPERADORA HOTELEIRA VILLA ROSSA LTDA',
  211: 'TROPICAL MOTEL LTDA',
  212: 'NEWKAR DISTRIBUIDORA DE PECAS LTDA',
  213: 'ALPHAVILLE GRACIOSA CLUBE',
  214: 'MRM RELACOES E EVENTOS LTDA',
  216: 'BIOLABOR - LABORATORIO DE ANALISES CLINICAS',
  217: 'NOVA GALREI GALVANOPLASTIA INDUSTRIAL',
  218: 'LINUS PAULING MEDICINA DIAGNOSTICA EIRELI',
  219: 'FARMA PONTE',
  223: 'ABRAO REZE COMERCIO DE VEICULOS LTDA',
  224: 'ANTONIO BOZELLI FILHO',
  226: 'ECOPLAST INDUSTRIA E COMERCIO DE RECICLADOS EIRELI',
  227: 'NOVA MILANO INVESTIMENTOS LTDA',
  359: 'SER EDUCACIONAL S.A.',
  362: 'HAPVIDA ASSISTENCIA MEDICA S.A.',
  366: 'FRANQUEADOS MCDONALDS',
  367: 'VENEZA NEGOCIOS E PARTICIPACOES SA',
  368: 'ZILDO LINO',
  369: 'BEVERDE EMPREENDIMENTOS',
  370: 'BAZZA DISTRIBUIDORA LTDA.',
  374: 'EVEN CONSTRUTORA',
  2025: 'VTAL',
};

export const getNomeEmpresa = (row) => {
  const cod = Number(row?.Cod_Empresa ?? row?.cod_empresa ?? row?.empresa);
  // 1) Backend retornou nome direto?
  const direto = row?.RAZAO_SOCIAL || row?.razao_social || row?.cliente
              || row?.Razao_Social || row?.RazaoSocial;
  const nome = (direto && String(direto).trim())
    ? String(direto).trim()
    : (cod && EMPRESA_NOME[cod]) || null;
  if (cod && nome) return `${cod} — ${nome}`;
  if (nome)         return nome;
  if (cod)          return String(cod);
  return '—';
};

export const TABS = [
  { id: 'aprovados',     label: 'Apontamentos',   cor: 'var(--success)', sub: 'CONFIRMADO' },
  { id: 'auditados',     label: 'Energia',        cor: '#7c6f9c', sub: 'regras selecionadas' },
  { id: 'inconclusivos', label: 'Inconclusivos',  cor: 'var(--warning)', sub: 'triagem: motor apontou, fora de Auditados' },
  { id: 'rejeitados',    label: 'Rejeitados',     cor: 'var(--danger)', sub: 'REFUTADO' },
  { id: 'agua',          label: '💧 Água',        cor: '#2b8fd6', sub: 'desvio de consumo m³' },
  { id: 'acer',          label: '🅰️ Acer',        cor: '#7c6f9c', sub: 'empresa 2028 — base própria' },
  { id: 'usinas',        label: '⚡ Usinas',      cor: '#d97706', sub: 'regras selecionadas nas faturas das usinas' },
];

export const STATUS_POR_TAB = {
  aprovados:     'CONFIRMADO',
  auditados:     'CONFIRMADO', // mesma fonte do Apontamentos; filtra ELEVADO_REAL no client
  inconclusivos: 'INCONCLUSIVO',
  rejeitados:    'REFUTADO',
};

// ⭐ FRC_MODE (DESATIVADO em 08/07/2026): tentei usar o sgeeasy como fonte, mas
// a decisão foi manter o motor sobre FATURA_DADOS_EXTRAIDOS (/fde-analise).
export const FRC_MODE = false;

// ⭐ MOTOR_MODE: fonte dos apontamentos = motor novo (regras_desvio.go F01-F05 ao
// vivo sobre a FATURA_DADOS_EXTRAIDOS), em vez da coluna fichas_apontadas do
// pipeline IA antigo (vazia → 0 casos). Quando true o front manda motor=1 e
// confia 100% no que o backend devolve (sem re-filtro client-side de CONFIRMADO).
export const MOTOR_MODE = true;

/* ────────────────────────────────────────────────────────────────────────────
   Helpers
   ──────────────────────────────────────────────────────────────────────────── */

export const fmtCurrency = (v) => {
  const n = Number(v);
  if (v == null || v === '' || Number.isNaN(n)) return '—';
  return `R$ ${n.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
};

// Retorna { flags: Set<'F02'..'F05'>, fonte: 'ia' | 'motor' | 'none' }
// Prioriza a decisão final da IA (fichas_confirmadas em decisao_final='CONFIRMADO')
// porque ela já refuta apontamentos do motor SQL via pós-validador determinístico.
// Cai pro motor SQL só se a IA ainda não decidiu.
//
// F01 é EXCLUÍDO da exibição: na prática esse apontamento é ruidoso (a IA
// tipicamente refuta ou converte em F02/F03), e visualmente confunde o usuário
// na coluna Flags. Mantemos os dados crus para auditoria, só não renderizamos.
export function obterFlagsExibicao(d) {
  const ehConfirmado = String(d.decisaoFinal || '').toUpperCase() === 'CONFIRMADO';
  if (ehConfirmado && d.fichasConfirmadasRaw) {
    try {
      const arr = JSON.parse(d.fichasConfirmadasRaw);
      if (Array.isArray(arr) && arr.length > 0) {
        const set = new Set(
          arr
            .map((s) => String(s).toUpperCase().trim())
            .filter((s) => /^F0[2-9]$/.test(s)) // F02..F09 (F01 excluído)
        );
        if (set.size > 0) return { flags: set, fonte: 'ia' };
      }
    } catch {
      // JSON inválido — cai pro motor
    }
  }
  const motor = new Set();
  // F01 propositalmente NÃO é incluído — ver comentário acima
  if (d.flagF02 === 1) motor.add('F02');
  if (d.flagF03 === 1) motor.add('F03');
  if (d.flagF04 === 1) motor.add('F04');
  if (d.flagF05 === 1) motor.add('F05');
  return { flags: motor, fonte: motor.size > 0 ? 'motor' : 'none' };
}

export const fmtPct = (v) => {
  const n = Number(v);
  if (Number.isNaN(n)) return '—';
  return `${n > 0 ? '+' : ''}${n.toFixed(1)}%`;
};

export const fmtDateTime = (v) => {
  if (!v) return '—';
  const d = new Date(v);
  if (Number.isNaN(d.getTime())) return '—';
  // dd/mm/aaaa hh:mm
  return d.toLocaleString('pt-BR', {
    day: '2-digit', month: '2-digit', year: 'numeric',
    hour: '2-digit', minute: '2-digit',
  });
};

// Normaliza mes_referencia em qualquer formato para 'MM/YYYY' (ex.: '09/2021').
// O banco hoje guarda o canônico 'MM-YYYY' (após sincronizar_links.py), mas
// versões antigas podem ter '2021-09', '2021-09-01', '09/2021' — tudo entra
// nesse formatador. Se não conseguir parsear, devolve a string crua.
export const fmtMesRef = (v) => {
  if (v == null) return '—';
  const s = String(v).trim();
  if (!s) return '—';
  // Já está 'MM/YYYY'
  if (/^\d{2}\/\d{4}$/.test(s)) return s;
  // 'MM-YYYY'
  if (/^\d{2}-\d{4}$/.test(s)) return `${s.slice(0, 2)}/${s.slice(3)}`;
  // 'YYYY-MM' ou 'YYYY-MM-DD' (com qualquer prefixo extra)
  const m = s.match(/^(\d{4})-(\d{2})/);
  if (m) return `${m[2]}/${m[1]}`;
  return s;
};

export const getRowLink = (r) => String(r?.Link ?? r?.link ?? '').trim();

export const parseAnalises = (raw) => {
  if (!raw) return null;
  if (typeof raw === 'object') return raw;
  try { return JSON.parse(raw); } catch { return null; }
};

export const getDecisao = (row) => {
  const a = parseAnalises(row?.resultado_analises);
  return a?.ia_opus_5_4_decisao || null;
};

export const extractFichas = (raw) => {
  if (!raw) return [];
  const s = String(raw);
  return [...new Set(s.match(/F\d{2}/gi) ?? [])].map(f => f.toUpperCase());
};

/* ────────────────────────────────────────────────────────────────────────────
   Página principal
   ──────────────────────────────────────────────────────────────────────────── */

// FATOR_RETENCAO_RESSARCIMENTO — Ago/2026: DEFINIDO EM 1.0 (100%, valor cheio) por decisão
// do usuário. A retenção de 42% foi REMOVIDA de todas as abas (Apontamentos, Auditados,
// Inconclusivos) + Água + Acer. Mantido como const p/ referência (espelha o backend = 1.0).
export const FATOR_RETENCAO_RESSARCIMENTO = 1.0;

// Ressarcimento estimado (F02): (consumo − média) × R$/kWh de energia. Como
// R$/kWh = valor_energia_ativa/kwh e excesso = kwh × d/(1+d), o kwh cancela →
// base × d/(1+d), com base = valor_energia_ativa. SEM fallback pro total da fatura
// (ICMS/TUSD/demanda inflavam). Sem energia → não estimado (0). d = desvio_pct_max/100.
// É o valor BRUTO — a retenção de 42% NÃO se aplica aqui (só no ressarcimento total).
export function calcRessEstimado(r) {
  const base = Number(r?.valor_energia_ativa) || 0;
  const d = Number(r?.desvio_pct_max ?? 0) / 100;
  if (!(base > 0) || !(d > 0)) return 0;
  return base * (d / (1 + d));
}
