// src/lib/chatRoteamento.js
// Decisões de roteamento dos chats (Assistente do solicitante e chat da equipe) que não dependem de rede.
// Ficam aqui, fora dos componentes, para o teste chatRoteamento.test.js cobrir frases reais — os erros de
// 08/12/2026 (Excel de 2 linhas; aviso "seu pedido #84" virando planilha) só apareceram em teste manual.

// Palavras que não trazem assunto: "me manda isso em excel", "pode gerar a planilha?", "joga isso no excel".
export const PALAVRAS_SO_EXCEL = new Set(('me mim manda mande mandar envia envie enviar traga traz trazer retorna retorne retornar '
  + 'gera gere gerar exporta exporte exportar baixa baixe baixar passa passe passar coloca coloque colocar faz faca fazer '
  + 'em no na num numa de da do pra para por favor pf pode podes poderia consegue voce vc isso isto essa esse esta este ai '
  + 'a o as os uma um resposta tabela lista arquivo formato excel planilha xlsx sim ok quero queria gostaria tambem agora '
  + 'tudo toda todo e com joga jogue jogar bota bote botar transforma transforme transformar converte converta converter '
  + 'salva salve salvar resultado resultados dados informacao informacoes acima anterior').split(' '));

const semAcento = (t) => String(t || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');

// ehSoPedidoDeExcel: a frase pede só "isso em Excel", sem assunto ou filtro novo. Pedido com assunto
// ("excel dos processos do Einstein em análise", "só os que estão em análise") vai para a interpretação.
export function ehSoPedidoDeExcel(frase) {
  const q = String(frase || '').trim();
  if (!q || q.length > 80 || !/\b(excel|planilha|xlsx)\b/i.test(q) || /^[#@]sistema\b/i.test(q)) return false;
  const resto = semAcento(q).replace(/[^a-z\s]/g, ' ').split(/\s+/).filter((w) => w && !PALAVRAS_SO_EXCEL.has(w));
  return resto.length === 0;
}

// respostaParaExportar: entre as mensagens do chat, a última resposta que vale exportar (assistente, com
// conteúdo, que não seja o próprio aviso "Pronto! Baixei a planilha").
export function respostaParaExportar(mensagens) {
  return [...(mensagens || [])].reverse().find((m) => m.role === 'assistant'
    && String(m.content || '').length > 80 && !String(m.content).startsWith('📥 Pronto! Baixei')) || null;
}

// pedidoDaResposta: se a resposta é o aviso de um pedido ("Seu pedido #84 ficou pronto"), o "isso" do
// "quero isso em excel" é o relatório daquele pedido. Devolve o número (string) ou null.
export function pedidoDaResposta(conteudo) {
  const m = String(conteudo || '').match(/pedido #(\d+)/i);
  return m ? m[1] : null;
}

// A frase PODE ser um pedido de fatura (quem decide é o servidor, que confere unidade e meses).
export const RE_FALA_DE_FATURA = /fatura|\bcontas?\b|\b2\s*[ªa]?\s*via|segunda\s+via|boleto|\bpdfs?\b/i;

// montarPedidoIA: texto que vai para a fila a partir da interpretação da OpenAI — pedido reescrito com o
// contexto da conversa, os filtros explícitos (o worker aplica todos) e o texto original quando difere.
export function montarPedidoIA(it, original) {
  const orig = String(original || '').trim();
  let s = String(it?.pedido_reescrito || orig).trim();
  if (it?.filtros?.length) s += `\nFiltros pedidos (aplicar todos): ${it.filtros.join('; ')}`;
  if (s.split('\n')[0].trim().toLowerCase() !== orig.toLowerCase()) s += `\n[Texto original do usuário] ${orig}`;
  return s;
}

// ── Atalhos do chat da equipe, na ORDEM em que valem (09/12/2026) ──────────────────────────────────────
// Antes cada atalho era um "if" solto no GlobalChatWidget e a ordem só existia ali. Agora a ordem está aqui
// e o teste cobre os conflitos. Defeito corrigido: com um pedido esperando "sim/não", "sim, em excel" caía
// no atalho do Excel (exportava a resposta anterior) em vez de confirmar o pedido.

// "nova tarefa / novo pedido / nova solicitação" (opcionalmente com "sure," antes) = #sistema
export const RE_NOVA_TAREFA = /^\s*(?:(?:oi|ol[aá]|ei)?[,\s]*sure[,\s]+)?(nova\s+tarefa|novo\s+pedido|nova\s+solicita[cç][aã]o)(?![a-zà-ú])[\s:,.\-–—]*/i;

// ehLembrete: "me lembra amanhã às 9h de…", "lembrete para a Luana segunda…" (pede quando).
export function ehLembrete(frase) {
  const q = String(frase || '');
  return /\blembrete\b|\blembr(e|ar)\b|\bme lembr/i.test(q)
    && /\b(para|pra|me)\b/i.test(q)
    && /amanh|hoje|\bàs?\b|\bas\b|\d{1,2}\s*[:h]|\d{1,2}\/\d{1,2}|segunda|ter[cç]a|quarta|quinta|sexta|s[aá]bado|domingo/i.test(q);
}

// ehSincronizarEmails: "sincroniza os e-mails", "por favor, vincular os emails…".
export function ehSincronizarEmails(frase) {
  return /^\s*(por favor,?\s*)?(sincroniz|vincul)\w*\b.*e-?mails?/i.test(String(frase || ''));
}

// atalhoDaFrase: o primeiro atalho que vale para a frase, ou null (segue para pedido/interpretação/Q&A).
//   confirmacaoPendente: há pedido ou reversão esperando "sim/não".
export function atalhoDaFrase(frase, { confirmacaoPendente = false } = {}) {
  const q = String(frase || '').trim();
  if (!q) return null;
  if (confirmacaoPendente && /^\s*(sim|n[ãa]o)\b/i.test(q)) return null; // resposta ao pedido vem primeiro
  if (ehSoPedidoDeExcel(q)) return 'excel';
  if (/^#rotinas\b/i.test(q)) return 'listar_rotinas';
  if (/^#rotina\b/i.test(q)) return 'rotina';
  if (!confirmacaoPendente && !/^[#@]sistema\b/i.test(q)) {
    if (ehLembrete(q)) return 'lembrete';
    if (ehSincronizarEmails(q)) return 'sincronizar_emails';
  }
  return null;
}
