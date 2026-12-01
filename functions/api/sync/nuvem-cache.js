import { tokenSyncValido, json } from '../../../lib/auth.js';

// Estado das rotinas da nuvem (01/12/2026, pedido do usuário "Pode fazer a mudança"): antes em public.nuvem_cache no Supabase, onde
// cada rodada lia o cache inteiro (~1,3 GB/dia de tráfego de saída só nas APIs dos cartões; o plano grátis tem 5 GB/mês). Agora na
// tabela nuvem_cache do D1 (migração 0039), lida pelas Edge Functions por esta rota com o token de sincronização.
//   GET  ?prefixo=cartoes-api:&depois=<nome>  -> {itens: {<nome sem o prefixo>: valor}, proximo: <nome>|null} (páginas de ~1 MB)
//   POST ?nome=cartoes-api:dia:2026-11-30     corpo = o valor em JSON -> {ok}
// Sem decodificar o JSON aqui (limite de CPU do plano grátis): o valor é guardado como texto, em partes, e devolvido como veio.
export const PREFIXOS = ['cartoes-api:', 'conferencia:', 'conciliacao:', 'cadastros:', 'push:'];
export const PARTE = 500_000;          // caracteres por linha (até ~1,5 MB em UTF-8; o D1 aceita 2 MB por linha)
export const PAGINA = 1_000_000;       // caracteres por resposta (passa disso só para não partir um valor)
const LINHAS = 60;                     // linhas lidas por página (pela chave primária)
const MAX = 20_000_000;

const prefixoValido = (p) => PREFIXOS.includes(p);
const nomeValido = (n) => typeof n === 'string' && n.length <= 250 && PREFIXOS.some((p) => n.startsWith(p) && n.length > p.length);
// limite de cima do intervalo do prefixo (ordem binária do SQLite): o último caractere + 1
const fimDoPrefixo = (p) => p.slice(0, -1) + String.fromCharCode(p.charCodeAt(p.length - 1) + 1);

export async function onRequestGet({ request, env }) {
  if (!tokenSyncValido(request, env)) return json({ erro: 'Não autorizado.' }, 401);
  const u = new URL(request.url);
  const prefixo = u.searchParams.get('prefixo') || '', depois = u.searchParams.get('depois') || '';
  if (!prefixoValido(prefixo)) return json({ erro: 'Prefixo fora da lista.' }, 400);
  const { results } = await env.DB.prepare(
    'SELECT nome, parte, valor FROM nuvem_cache WHERE nome >= ?1 AND nome < ?2 AND nome > ?3 ORDER BY nome, parte LIMIT ' + LINHAS)
    .bind(prefixo, fimDoPrefixo(prefixo), depois).all();
  const grupos = [];
  for (const r of results || []) {
    const g = grupos[grupos.length - 1];
    if (g && g.nome === r.nome) g.partes.push(r.valor); else grupos.push({ nome: r.nome, partes: [r.valor] });
  }
  // página cheia: o último nome pode ter mais partes adiante; fica para a próxima (a não ser que seja o único)
  const cheia = (results || []).length === LINHAS;
  if (cheia && grupos.length > 1) grupos.pop();
  const itens = [];
  let tamanho = 0, proximo = null;
  for (const g of grupos) {
    const v = g.partes.join('');
    itens.push(JSON.stringify(g.nome.slice(prefixo.length)) + ':' + v);
    tamanho += v.length;
    if (tamanho >= PAGINA) { proximo = g.nome; break; }
  }
  if (!proximo && cheia && grupos.length) proximo = grupos[grupos.length - 1].nome;
  return new Response('{"itens":{' + itens.join(',') + '},"proximo":' + JSON.stringify(proximo) + '}',
    { headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' } });
}

export async function onRequestPost({ request, env }) {
  if (!tokenSyncValido(request, env)) return json({ erro: 'Não autorizado.' }, 401);
  const nome = new URL(request.url).searchParams.get('nome');
  if (!nomeValido(nome)) return json({ erro: 'Nome fora da lista.' }, 400);
  const texto = await request.text();
  if (!texto || texto.length > MAX || !/^\s*[[{"\-0-9tfn]/.test(texto)) return json({ erro: 'Valor inválido.' }, 400);
  const em = new Date().toISOString().slice(0, 19) + 'Z';
  const st = [env.DB.prepare('DELETE FROM nuvem_cache WHERE nome = ?').bind(nome)];
  for (let i = 0, k = 0; i < texto.length; i += PARTE, k++) {
    st.push(env.DB.prepare('INSERT INTO nuvem_cache (nome, parte, valor, em) VALUES (?, ?, ?, ?)').bind(nome, k, texto.slice(i, i + PARTE), em));
  }
  await env.DB.batch(st);   // numa transação: quem lê vê o valor antigo ou o novo, nunca metade
  return json({ ok: true, partes: st.length - 1 });
}
