import api from './apiClient';

// Relatório de priorização dos deferidos (Luana) — backend: handlers/relatorio_priorizacao_handler.go
export async function getRelatorioPriorizacao({ encerrados = false } = {}) {
  const { data } = await api.get('/relatorios/priorizacao', { params: encerrados ? { encerrados: 1 } : {} });
  return data;
}

export async function salvarPriorizacao(idProcesso, payload) {
  const { data } = await api.put(`/relatorios/priorizacao/${idProcesso}`, payload);
  return data;
}

export async function registrarComprovante(idProcesso, payload) {
  const { data } = await api.post(`/relatorios/priorizacao/${idProcesso}/comprovante`, payload);
  return data;
}

export async function apagarComprovante(idComprovante) {
  const { data } = await api.delete(`/relatorios/priorizacao/comprovante/${idComprovante}`);
  return data;
}

// Excel no formato do dashboard da Luana (gerado no backend). mes = 'AAAA-MM'
// semFinalizados: "criar relatório próximo mês" — os já finalizados (enviados ao financeiro) não entram
export async function baixarRelatorioPriorizacaoXlsx(mes, { semFinalizados = false } = {}) {
  const params = {};
  if (mes) params.mes = mes;
  if (semFinalizados) params.sem_finalizados = 1;
  const resp = await api.get('/relatorios/priorizacao/xlsx', { params, responseType: 'blob' });
  const cd = resp.headers?.['content-disposition'] || '';
  const m = cd.match(/filename="?([^"]+)"?/);
  const nome = m ? m[1] : `Relatorio_Priorizacao_${mes || ''}.xlsx`;
  const url = URL.createObjectURL(resp.data);
  const a = document.createElement('a');
  a.href = url; a.download = nome; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}
