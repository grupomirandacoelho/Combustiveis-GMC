// Listas por diferença (30/11/2026, pedido do usuário: "não faz sentido baixar toda uma lista para alterar uma informação").
// O portal guarda a lista do Editar abastecimentos (base-copia) e o histórico do Consolidador (consolidacao) inteiros uma vez e, quando
// mudam, entrega {base, delta}: base = a cópia guardada; delta = só as linhas novas ou alteradas desde ela (mesmo formato colunar, com
// dicionário próprio) e os ids que saíram (excluidos). Aqui as duas partes viram a lista no formato de sempre.
// Sem nuvem nem rede: usado pelo navegador e pela nuvem (copiado para supabase/functions/_shared pelo scripts/nuvem_publicar.mjs).

// onde estão os valores de uma coluna codificada: dic[coluna] (as duas listas) ou veiculos/postos (colunas v e p do Consolidador)
function fonteDe(lista, col) {
  if (lista.dic && Array.isArray(lista.dic[col])) return lista.dic[col];
  if (col === 'v' && Array.isArray(lista.veiculos)) return lista.veiculos;
  if (col === 'p' && Array.isArray(lista.postos)) return lista.postos;
  return null;
}

// x: a lista inteira (devolvida como veio) ou {base, delta}
export function juntarDiferenca(x) {
  if (!x || typeof x !== 'object' || !('base' in x)) return x;
  const B = x.base, D = x.delta;
  if (!D || !D.col || !B || !B.col || !Array.isArray(B.col.id) || !Array.isArray(B.col.linha)) return B;
  const colunas = Object.keys(B.col);
  const idsD = D.col.id || [];
  const sai = new Set([...(D.excluidos || []), ...idsD]);
  // linhas que ficam: as da base que não saíram nem mudaram + todas as da diferença, na ordem da coluna linha
  const linhas = [];
  for (let i = 0; i < B.col.id.length; i++) if (!sai.has(B.col.id[i])) linhas.push([B, i]);
  for (let i = 0; i < idsD.length; i++) linhas.push([D, i]);
  const nLinha = (L, i) => { const v = L.col.linha[i]; return v === null || v === undefined ? Infinity : v; };
  linhas.sort((a, b) => nLinha(a[0], a[1]) - nLinha(b[0], b[1]));

  // colunas codificadas: os valores da base continuam com o mesmo número; os novos entram no fim do dicionário
  const dicNovo = {}, indice = {};
  for (const c of colunas) {
    const f = fonteDe(B, c);
    if (!f) continue;
    dicNovo[c] = f.slice();
    indice[c] = null;   // montado só se a diferença trouxer um valor novo
  }
  const numero = (c, valor) => {
    if (!indice[c]) { indice[c] = new Map(); dicNovo[c].forEach((v, k) => { const s = JSON.stringify(v); if (!indice[c].has(s)) indice[c].set(s, k); }); }
    const s = JSON.stringify(valor === undefined ? null : valor);
    let k = indice[c].get(s);
    if (k === undefined) { k = dicNovo[c].length; dicNovo[c].push(valor === undefined ? null : valor); indice[c].set(s, k); }
    return k;
  };
  const col = {};
  for (const c of colunas) col[c] = new Array(linhas.length);
  linhas.forEach(([L, i], j) => {
    for (const c of colunas) {
      const bruto = L.col[c] ? L.col[c][i] : null;
      if (!(c in dicNovo)) { col[c][j] = bruto === undefined ? null : bruto; continue; }
      if (L === B) { col[c][j] = bruto; continue; }
      const f = fonteDe(D, c);
      col[c][j] = bruto === null || bruto === undefined || !f ? null : numero(c, f[bruto]);
    }
  });

  const r = { ...B, versao: D.versao ?? B.versao, geradoEm: D.geradoEm ?? B.geradoEm, seq: D.seq ?? B.seq, linhas: linhas.length, col };
  delete r.desde; delete r.excluidos;
  if (B.dic) { r.dic = { ...B.dic }; for (const c of Object.keys(dicNovo)) if (c in B.dic) r.dic[c] = dicNovo[c]; }
  if ('v' in dicNovo && Array.isArray(B.veiculos)) r.veiculos = dicNovo.v;
  if ('p' in dicNovo && Array.isArray(B.postos)) r.postos = dicNovo.p;
  if ('datamax' in B && Array.isArray(col.dt)) r.datamax = col.dt.reduce((m, v) => (v !== null && v > m ? v : m), -Infinity);
  if (Array.isArray(B.fontes) && B.fontes.length) r.fontes = [{ ...B.fontes[0], linhas: linhas.length, novas: linhas.length }, ...B.fontes.slice(1)];
  return r;
}
