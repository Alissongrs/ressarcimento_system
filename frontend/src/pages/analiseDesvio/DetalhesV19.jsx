// src/pages/analiseDesvio/DetalhesV19.jsx
import { getDecisao } from './comum.js';
import { Secao, KV, PassibilidadeBadge } from './Badges.jsx';

export function DetalhesV19({ row }) {
  // Backend pode mandar tudo achatado OU em seções; vou aceitar ambos
  const ident   = row.identificacao || {};
  const med     = row.medicao || {};
  const parcel  = row.parcelamento || {};
  const comp    = row.compensacao || {};
  const histA   = row.historico_art113 || {};
  const reg     = row.regulacao || {};
  const band    = row.bandeira || {};
  const arit    = row.aritmetica || {};
  const extr    = row.extracao || {};
  const status  = row.status_passibilidade;
  const histCons = Array.isArray(row.historico_consumo) ? row.historico_consumo : [];

  // Decisão da IA + texto cru (sempre disponíveis quando a fatura foi analisada)
  const decisao = getDecisao(row) || {};
  const analiseTexto = row?.resultado_analises?.analise_ia_texto || '';

  // Se nada do v19 foi populado, mostra resumo da IA + texto + dica
  const temDadosV19 = parcel.y || comp.ja_aplicada || histA.ciclos_min_max_consecutivos
                       || extr.score_confianca !== null || histCons.length > 0;

  if (!temDadosV19) {
    return (
      <div className="space-y-3">
        {/* Aviso */}
        <div className="rounded-lg border border-[color-mix(in_srgb,var(--warning)_30%,transparent)] bg-[color-mix(in_srgb,var(--warning)_5%,transparent)] p-3 text-[11px]">
          <div className="flex items-start gap-2">
            <span className="text-base">⚠️</span>
            <div className="flex-1 space-y-1">
              <div className="font-semibold text-[var(--warning)]">
                Esta fatura ainda não passou pelo <code className="px-1 bg-[var(--cpv2-surface-2)] rounded">pdf_pipeline_v2</code>
              </div>
              <div className="opacity-70">
                A Fase 4 do reprocessamento só rodou nas {row.id ? '989 ' : ''}faturas com
                <code className="px-1 mx-0.5 bg-[var(--cpv2-surface-2)] rounded">decisao_final=CONFIRMADO</code>.
                Esta fatura é <span className="font-semibold">{decisao?.decisao_final || 'sem decisão'}</span>,
                então as colunas v19 estão vazias.
              </div>
              <div className="opacity-50 text-[10px] pt-1">
                Para popular: <code className="px-1 bg-[var(--cpv2-surface-2)] rounded">python reprocessar_v2.py --id {row.id} --force</code>
              </div>
            </div>
          </div>
        </div>

        {/* Decisão IA — o que existe */}
        {(decisao?.decisao_final || decisao?.fichas_confirmadas?.length > 0) && (
          <Secao titulo="🤖 Decisão atual da IA (gpt-5.4)" cor="var(--accent-2)">
            <KV label="Decisão final" value={decisao.decisao_final} />
            <KV label="Ficha principal" value={decisao.ficha_principal} />
            <KV label="Fichas confirmadas" value={Array.isArray(decisao.fichas_confirmadas) ? decisao.fichas_confirmadas.join(', ') : decisao.fichas_confirmadas} />
            <KV label="Confiança final" value={decisao.confianca_final ? `${decisao.confianca_final}%` : null} mono />
            <KV label="Percentual ressarcimento" value={decisao.percentual_ressarcimento ? `${decisao.percentual_ressarcimento}%` : null} mono />
            {decisao.justificativa && (
              <div className="mt-2 pt-2 border-t border-[var(--cpv2-border)]/30">
                <div className="text-[10px] opacity-60 mb-1">JUSTIFICATIVA</div>
                <div className="text-xs whitespace-pre-wrap leading-relaxed opacity-90">{decisao.justificativa}</div>
              </div>
            )}
            {decisao.recomendacao && (
              <div className="mt-2 pt-2 border-t border-[var(--cpv2-border)]/30">
                <div className="text-[10px] opacity-60 mb-1">RECOMENDAÇÃO</div>
                <div className="text-xs whitespace-pre-wrap leading-relaxed opacity-90">{decisao.recomendacao}</div>
              </div>
            )}
          </Secao>
        )}

        {/* Identificação básica que sempre vem */}
        <Secao titulo="Identificação" cor="color-mix(in srgb, var(--fg) 55%, transparent)">
          <KV label="ID" value={row.id} mono />
          <KV label="UC" value={row.UC ?? row.uc} mono />
          <KV label="Mês ref." value={row.Mes_Ref ?? row.mes_ref} mono />
          <KV label="Concessionária" value={row.Concessionaria ?? row.distribuidora} />
          <KV label="Cliente" value={row.RAZAO_SOCIAL || row.nome_cliente} />
          <KV label="Valor fatura" value={row.RS_Total_Fatura} currency />
        </Secao>

        {/* Texto cru da IA */}
        {analiseTexto && (
          <details className="rounded-md border border-[var(--cpv2-border)] bg-[var(--cpv2-surface-2)] p-2" open>
            <summary className="text-[10px] uppercase tracking-wider opacity-60 cursor-pointer">
              🤖 Texto completo da análise IA ({analiseTexto.length.toLocaleString()} chars) — clique para colapsar
            </summary>
            <pre className="mt-2 text-[10px] whitespace-pre-wrap opacity-80 max-h-96 overflow-y-auto leading-relaxed">
              {analiseTexto}
            </pre>
          </details>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-2">
        <div className="text-[11px] opacity-60 font-semibold uppercase tracking-wider">
          📋 Detalhes v19 (pdf_pipeline + IA revisor)
        </div>
        {status && <PassibilidadeBadge status={status} />}
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
        {/* Identificação */}
        <Secao titulo="Identificação" cor="var(--accent-2)">
          <KV label="Nº fatura" value={ident.numero_fatura} mono />
          <KV label="Cliente" value={ident.nome_cliente} />
          <KV label="Modalidade" value={ident.modalidade_tarifaria} />
          <KV label="Tensão" value={ident.tensao_fornecimento} />
          <KV label="Grupo" value={ident.grupo_tarifario} />
          <KV label="Medidor Nº" value={ident.numero_medidor} mono />
        </Secao>

        {/* Medição */}
        <Secao titulo="Medição (leituras + consumo)" cor="var(--success)">
          <KV label="Consumo Ponta" value={med.consumo_ponta_kwh} mono />
          <KV label="Consumo F.Ponta" value={med.consumo_fponta_kwh} mono />
          <KV label="Leit. Ant. P" value={med.leit_ant_ponta} mono />
          <KV label="Leit. Atu. P" value={med.leit_atu_ponta} mono />
          <KV label="Leit. Ant. FP" value={med.leit_ant_fponta} mono />
          <KV label="Leit. Atu. FP" value={med.leit_atu_fponta} mono />
          <KV label="Constante K" value={med.constante_k} mono />
        </Secao>

        {/* Parcelamento Art.113/323 (cluster mais importante) */}
        <Secao titulo="🚨 Parcelamento Art.113/323" cor="var(--danger)">
          <KV label="Parcela atual" value={parcel.x ? `${parcel.x}/${parcel.y}` : null} mono />
          <KV label="Alerta" value={parcel.alerta} />
          <KV label="Regime" value={parcel.regime_norma} mono />
          <KV label="Mês origem" value={parcel.fatura_origem} mono />
          <KV label="Valor unitário" value={parcel.valor_unitario_rs} currency />
          <KV label="Valor efetivo (com encargos)" value={parcel.valor_unitario_efetivo_rs} currency />
          <KV label="Encargos extras" value={parcel.encargos_extras_rs} currency />
          <KV label="Total dívida" value={parcel.total_estimado_rs} currency />
          <KV label="Juros embutidos %" value={parcel.juros_embutidos_pct} mono />
        </Secao>

        {/* Compensação (anti-dupla-devolução) */}
        <Secao titulo="⚠️ Compensação (anti-dupla)" cor="var(--warning)">
          <KV label="Já aplicada" value={comp.ja_aplicada} bool />
          <KV label="Valor real reconstruído" value={comp.valor_origem_real_rs} currency />
          <KV label="Devolução em dobro CDC" value={comp.devolucao_em_dobro} bool />
        </Secao>

        {/* Histórico Art.113 */}
        <Secao titulo="Histórico Art.113" cor="#7c6f9c">
          <KV label="Ciclos MIN consecutivos" value={histA.ciclos_min_max_consecutivos} mono />
          <KV label="Ciclos MED consecutivos" value={histA.ciclos_med_max_consecutivos} mono />
          <KV label="Ciclo infinito Art.113" value={histA.ciclo_infinito} bool />
          <KV label="MIN_PROLONGADO falso positivo" value={histA.min_prolongado_falso_positivo} bool />
          <KV label="Status leitura" value={histA.status_leitura_mes_atual} />
        </Secao>

        {/* Regulação / Cliente */}
        <Secao titulo="Regulação / Cliente" cor="#7c6f9c">
          <KV label="UC pública (terceiro)" value={reg.uc_publica_operada_por_terceiro} bool />
          <KV label="Mercado livre / ACL" value={reg.mercado_livre_acl} bool />
          <KV label="Det. Judicial Proc." value={reg.determinacao_judicial_processo} mono />
          <KV label="Dívidas anteriores mesma UC" value={reg.dividas_anteriores_mesma_uc} mono />
        </Secao>

        {/* Bandeira / Reativos */}
        <Secao titulo="Bandeira / Reativos" cor="var(--accent-3)">
          <KV label="Tipo bandeira" value={band.tipo} />
          <KV label="Valor bandeira" value={band.valor_rs} currency />
          <KV label="Reativo excedente (UFER/DMCR)" value={band.reativo_excedente_rs} currency />
        </Secao>

        {/* Validação aritmética */}
        <Secao titulo="Aritmética" cor="var(--accent-2)">
          <KV label="Total calculado" value={arit.total_calculado_rs} currency />
          <KV label="Diff %" value={arit.diff_pct} mono />
          <KV label="OK?" value={arit.ok} bool />
        </Secao>

        {/* Score / extração */}
        <Secao titulo="Extração / Auditoria" cor="color-mix(in srgb, var(--fg) 55%, transparent)">
          <KV label="Score (0-100)" value={extr.score_confianca} mono />
          <KV label="Revisada por GPT" value={extr.revisada_por_gpt} bool />
          <KV label="Modelo revisor" value={extr.modelo_revisor} mono />
          <KV label="Hash" value={extr.hash} mono />
          <KV label="Revisado em" value={extr.revisao_em} mono />
        </Secao>
      </div>

      {/* Histórico de consumo (12-13 meses) */}
      {histCons.length > 0 && (
        <Secao titulo={`Histórico de consumo (${histCons.length} meses)`} cor="var(--success)">
          <div className="overflow-x-auto -mx-1">
            <table className="w-full text-[10px]">
              <thead>
                <tr className="opacity-60">
                  <th className="text-left px-1 py-0.5">Mês</th>
                  <th className="text-right px-1 py-0.5">kWh</th>
                  <th className="text-center px-1 py-0.5">Tipo</th>
                </tr>
              </thead>
              <tbody>
                {histCons.map((h, i) => (
                  <tr key={i} className="border-t border-[var(--cpv2-border)]/20">
                    <td className="px-1 py-0.5 font-mono">{h.mes}</td>
                    <td className="px-1 py-0.5 text-right font-mono">{Number(h.kwh ?? 0).toLocaleString('pt-BR')}</td>
                    <td className="px-1 py-0.5 text-center">
                      <span className={
                        h.tipo === 'LID' ? 'text-[var(--success)]' :
                        h.tipo === 'MED' ? 'text-[var(--warning)]' :
                        h.tipo === 'MIN' ? 'text-[var(--danger)]' : 'opacity-50'
                      }>{h.tipo || '—'}</span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Secao>
      )}

      {/* Texto cru da IA (collapsible) */}
      {row.resultado_analises?.analise_ia_texto && (
        <details className="rounded-md border border-[var(--cpv2-border)] bg-[var(--cpv2-surface-2)] p-2">
          <summary className="text-[10px] uppercase tracking-wider opacity-60 cursor-pointer">
            🤖 Texto completo da análise IA (clique para expandir)
          </summary>
          <pre className="mt-2 text-[10px] whitespace-pre-wrap opacity-80 max-h-96 overflow-y-auto">
            {row.resultado_analises.analise_ia_texto}
          </pre>
        </details>
      )}
    </div>
  );
}
