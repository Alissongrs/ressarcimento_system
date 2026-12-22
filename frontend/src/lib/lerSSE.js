// src/lib/lerSSE.js
// Separa eventos SSE de um texto que chega aos pedaços (fetch com streaming).
export function criarLeitorSSE(onEvento) {
  let buf = '';
  return (pedaco) => {
    buf += pedaco.replace(/\r/g, '');
    let i;
    while ((i = buf.indexOf('\n\n')) >= 0) {
      const bloco = buf.slice(0, i);
      buf = buf.slice(i + 2);
      let tipo = 'message';
      const dados = [];
      bloco.split('\n').forEach((l) => {
        if (l.startsWith('event:')) tipo = l.slice(6).trim();
        else if (l.startsWith('data:')) dados.push(l.slice(5).trim());
      });
      if (dados.length) onEvento(tipo, dados.join('\n'));
    }
  };
}
