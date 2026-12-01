import { usuarioDaSessao, json } from '../../../lib/auth.js';
import { pode } from '../../../lib/permissoes.js';

// Operacional > Editar abastecimentos (correções na CONTROLES\Base_copia.xlsx, gravadas pelo vigia).
// GET  /api/base-copia   alterações pendentes e as dos últimos 7 dias (a página sobrepõe à lista até ela ser republicada)
// POST /api/base-copia   {itens: [{linha, placa, data, acao, celulas: {coluna: valor}, antes: {coluna: valor}}]}
//   acao 'editar' (padrão): células novas; acao 'excluir': celulas {} (o vigia apaga a linha da Base_copia)
// Publicar (01/12/2026, usuário: "O ideal seria eu alterar os abastecimentos e depois eles entram no banco de dados, quando eu clico em
// publicar"): as correções esperam a publicação (espera = 1) e o GET devolve também os lotes que esperam (lotes: [{id, ..., linhas}]).
// As linhas desses lotes aparecem na tela com linha = -(id × 100000 + posição) (LINHA_LOTE); corrigir ou excluir uma delas muda o próprio
// lote no D1 (excluída vira null), quantas vezes for preciso, e nada vai para o banco antes do clique em "Publicar nos dashboards".
const NUMEROS = new Set(['O', 'P', 'Q', 'R', 'S', 'T']);   // litros, vl/litro, hodômetro, km rodados, km/litro, valor emissão
const TEXTOS = new Set(['AB', 'AD']);                // informação adicional 1 e 3
const PLACA = /^[A-Z]{3}\d[A-Z0-9]\d{2}$/;           // F: ABC1234 ou ABC1D23 (sem traço)
const MAX_ITENS = 300;
export const LINHA_LOTE = 100000;   // linha da tela de um abastecimento de lote esperando: -(id do lote × LINHA_LOTE + posição)
export const deLote = (linha) => (linha < 0 ? { lote: Math.floor(-linha / LINHA_LOTE), pos: -linha % LINHA_LOTE } : null);
// coluna da planilha (A, B, ..., AB) -> posição na linha do lote ([fonte, A, B, ...])
export const posColuna = (c) => [...c].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0);
// chaves placa§hodômetro§combustível -> data (como o Consolidador e as APIs gravam no lote), refeitas depois de uma correção
export const chavesDoLote = (linhas) => linhas.filter((l) => Array.isArray(l) && l[17] !== null && l[17] !== undefined && l[17] !== '')
  .map((l) => [[l[6], l[17], l[14]].join('§'), l[5]]);

function valido(it) {
  if (!it || !Number.isInteger(it.linha) || (it.linha < 2 && !(it.linha < 0 && deLote(it.linha).lote > 0)) || typeof it.placa !== 'string' || !it.placa.trim() ||
      typeof it.data !== 'number' || !Number.isFinite(it.data) || !it.celulas || typeof it.celulas !== 'object') return false;
  const acao = it.acao === undefined ? 'editar' : it.acao;
  if (acao === 'excluir') return Object.keys(it.celulas).length === 0;
  if (acao !== 'editar') return false;
  const cols = Object.keys(it.celulas);
  if (!cols.length) return false;
  return cols.every((c) => {
    const v = it.celulas[c];
    if (NUMEROS.has(c)) return v === null || (typeof v === 'number' && Number.isFinite(v) && Math.abs(v) < 1e9);
    if (TEXTOS.has(c)) return v === null || (typeof v === 'string' && v.length <= 200);
    if (c === 'E') return typeof v === 'number' && v >= 43831 && v < 73051;   // data e hora (série do Excel, 2020 a 2099)
    if (c === 'F') return typeof v === 'string' && PLACA.test(v);
    if (c === 'L') return typeof v === 'string' && v.trim().length >= 3 && v.length <= 80;   // motorista
    return false;
  });
}

export async function onRequestGet({ request, env }) {
  const u = await usuarioDaSessao(env.DB, request);
  if (!u) return json({ erro: 'Não conectado.' }, 401);
  if (!pode(u, 'abastecimentos')) return json({ erro: 'Seu acesso não inclui a edição de abastecimentos.' }, 403);
  // em duas partes que usam índice (30/11/2026: com OR a tabela inteira era lida a cada chamada e o D1 estourou o limite diário)
  const { results } = await env.DB.prepare(
    `SELECT id, criado_em, usuario_nome, linha, placa, data, acao, celulas, antes, estado, mensagem, aplicada_em, espera FROM alteracoes_base_copia WHERE estado IN ('pendente', 'aguardando')
      UNION SELECT id, criado_em, usuario_nome, linha, placa, data, acao, celulas, antes, estado, mensagem, aplicada_em, espera FROM alteracoes_base_copia INDEXED BY idx_alteracoes_base_copia_criado WHERE criado_em >= strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-7 days')
      ORDER BY id DESC LIMIT 1000`).all();
  // lotes que esperam a publicação (índice de banco_aplicado_em: só os pendentes são lidos)
  const lotes = await env.DB.prepare(`SELECT id, criado_em, usuario_nome, resumo, linhas FROM consolidador_lotes
    WHERE banco_aplicado_em IS NULL AND estado <> 'erro' AND espera = 1 ORDER BY id`).all();
  return json({
    podeEditar: pode(u, 'abastecimentos-editar'),
    alteracoes: results.map((r) => ({ ...r, celulas: JSON.parse(r.celulas), antes: JSON.parse(r.antes) })),
    lotes: lotes.results.map((l) => {
      let origem = null;
      try { origem = JSON.parse(l.resumo).origem || null; } catch {}
      return { id: l.id, criado_em: l.criado_em, usuario_nome: l.usuario_nome, origem, linhas: JSON.parse(l.linhas) };
    }),
  });
}

export async function onRequestPost({ request, env }) {
  const origem = request.headers.get('Origin');
  if (origem && origem !== new URL(request.url).origin) return json({ erro: 'Origem não permitida.' }, 403);
  const u = await usuarioDaSessao(env.DB, request);
  if (!u) return json({ erro: 'Sua sessão terminou. Entre de novo.' }, 401);
  if (!pode(u, 'abastecimentos-editar')) return json({ erro: 'Seu acesso aos abastecimentos é só de consulta.' }, 403);
  let d;
  try { d = await request.json(); } catch { return json({ erro: 'Dados inválidos.' }, 400); }
  const itens = Array.isArray(d.itens) ? d.itens : [];
  if (!itens.length) return json({ erro: 'Nenhuma alteração para salvar.' }, 400);
  if (itens.length > MAX_ITENS) return json({ erro: `Salve no máximo ${MAX_ITENS} abastecimentos por vez.` }, 400);
  if (!itens.every(valido)) return json({ erro: 'Alterações fora do formato. Recarregue a página e tente de novo.' }, 400);
  const daBase = itens.filter((it) => it.linha > 0), doLote = itens.filter((it) => it.linha < 0);
  // abastecimentos de lotes que esperam a publicação: a correção muda o próprio lote
  const porLote = new Map();
  for (const it of doLote) { const { lote } = deLote(it.linha); if (!porLote.has(lote)) porLote.set(lote, []); porLote.get(lote).push(it); }
  const mudancas = [];
  for (const [id, its] of porLote) {
    const l = await env.DB.prepare(`SELECT linhas, resumo FROM consolidador_lotes WHERE id = ? AND banco_aplicado_em IS NULL AND estado <> 'erro' AND espera = 1`).bind(id).first();
    if (!l) return json({ erro: 'O lote ' + id + ' já foi gravado no banco (ou publicado). Recarregue a página para ver como ficou.' }, 409);
    const linhas = JSON.parse(l.linhas);
    for (const it of its) {
      const pos = deLote(it.linha).pos, linha = linhas[pos];
      if (!Array.isArray(linha) || String(linha[6] ?? '').trim().toUpperCase() !== it.placa.trim().toUpperCase()) {
        return json({ erro: 'Um abastecimento do lote ' + id + ' mudou ou já foi excluído. Recarregue a página e tente de novo.' }, 409);
      }
      if (it.acao === 'excluir') linhas[pos] = null;
      else for (const [c, v] of Object.entries(it.celulas)) linha[posColuna(c)] = v;
    }
    let resumo = {};
    try { resumo = JSON.parse(l.resumo) || {}; } catch {}
    resumo = { ...resumo, editadoEm: new Date().toISOString().slice(0, 19) + 'Z', editadoPor: u.nome };
    mudancas.push(env.DB.prepare(`UPDATE consolidador_lotes SET linhas = ?, chaves = ?, resumo = ? WHERE id = ? AND banco_aplicado_em IS NULL AND espera = 1`)
      .bind(JSON.stringify(linhas), JSON.stringify(chavesDoLote(linhas)), JSON.stringify(resumo), id));
  }
  // correções de abastecimentos que já estão no banco: esperam a publicação (espera = 1)
  const stmts = daBase.map((it) => env.DB.prepare(
    `INSERT INTO alteracoes_base_copia (usuario_id, usuario_nome, linha, placa, data, acao, celulas, antes, espera) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1)
     RETURNING id, criado_em, usuario_nome, linha, placa, data, acao, celulas, antes, estado, mensagem, aplicada_em, espera`)
    .bind(u.id, u.nome, it.linha, it.placa.trim().toUpperCase(), it.data, it.acao === 'excluir' ? 'excluir' : 'editar',
          JSON.stringify(it.celulas), JSON.stringify(it.antes && typeof it.antes === 'object' ? it.antes : {})));
  const res = await env.DB.batch([...stmts, ...mudancas]);
  const alteracoes = res.slice(0, stmts.length).map((r) => r.results[0]).map((r) => ({ ...r, celulas: JSON.parse(r.celulas), antes: JSON.parse(r.antes) }));
  return json({ ok: true, alteracoes, lotes: porLote.size }, 201);
}
