import React from 'react';

// Prazos de conexão da usina (campo `prazos` de GET /api/v1/usinas/detalhe). Acompanhamento do que os
// contratos e as faturas mostram; não é apontamento e não tem valor em reais.

const dataBR = (d) => (/^\d{4}-\d{2}-\d{2}$/.test(d || '') ? d.split('-').reverse().join('/') : '—');

function Dado({ rotulo, valor, nota }) {
  return (
    <div className="rounded-md px-2 py-1.5 border border-[var(--cpv2-border)]">
      <div className="text-[11px] opacity-70">{rotulo}</div>
      <div className="text-xs font-semibold break-words">{valor}</div>
      {nota && <div className="text-[11px] opacity-70 break-words">{nota}</div>}
    </div>
  );
}

export default function PrazosConexao({ prazos }) {
  if (!prazos?.length) return null;
  return (
    <div className="rounded-lg p-3 border border-[var(--cpv2-border)] bg-[var(--cpv2-surface)]">
      <div className="text-sm font-semibold">Prazos de conexão</div>
      <div className="text-[11px] opacity-70">
        Prazo da distribuidora no contrato, comparado com a 1ª leitura das faturas. A 1ª leitura mostra que a usina já estava
        ligada, mas não prova o dia da conexão. Não há valor de ressarcimento calculado.
      </div>
      {prazos.map((p, i) => (
        <div key={i} className="mt-3 space-y-2">
          <div className="text-xs"><b>{p.situacao}</b> · {p.prazo}</div>
          <div className="grid gap-1.5" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(170px, 1fr))' }}>
            <Dado rotulo="Início da contagem" valor={dataBR(p.inicio)} nota={p.inicio_evento} />
            <Dado rotulo="Limite" valor={dataBR(p.limite)} />
            <Dado rotulo="Obra de rede no cadastro" valor={dataBR(p.obra_cadastro)} nota={p.obra_cadastro ? 'pista, não prova' : ''} />
            <Dado rotulo="1ª leitura em fatura" valor={dataBR(p.primeira_leitura)} />
            {p.dias_depois > 0 && <Dado rotulo="Do limite até a 1ª leitura" valor={`${p.dias_depois} dias`} />}
            <Dado rotulo="Conclusão provada" valor={p.conclusao ? dataBR(p.conclusao) : 'falta documento'} />
          </div>
          {p.observacao && <div className="text-xs break-words"><b>Observações:</b> {p.observacao}</div>}
          {p.falta_provar && <div className="text-xs break-words"><b>Falta provar:</b> {p.falta_provar}</div>}
          <div className="text-xs break-words">
            <b>Documento:</b> {p.documento}
            {/^https?:\/\//.test(p.documento_url || '') && (
              <a href={p.documento_url} target="_blank" rel="noreferrer" className="ml-2 text-[var(--accent)] hover:underline">abrir o arquivo</a>
            )}
          </div>
        </div>
      ))}
    </div>
  );
}
