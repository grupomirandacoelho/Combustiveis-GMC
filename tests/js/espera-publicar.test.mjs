// 01/12/2026 (usuário: "O ideal seria eu alterar os abastecimentos e depois eles entram no banco de dados, quando eu clico em publicar
// [...] bom que podemos alterar várias vezes sem alterar dentro do banco"; decisões "Tudo espera" e "Dá erro e você me chama"):
// lotes e correções com espera = 1 só vão para o banco no "Publicar nos dashboards"; os abastecimentos dos lotes que esperam aparecem
// no Editar abastecimentos e a correção muda o próprio lote. D1 de verdade (SQLite com todas as migrações) e banco simulado.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { aplicarPendentes, seguirPublicacao } from '../../lib/aplicar-banco.js';
import { sha256 } from '../../lib/auth.js';
import * as BaseCopia from '../../functions/api/base-copia/index.js';
import * as Publicar from '../../functions/api/abastecimentos/publicar.js';

const PASTA = new URL('../../migrations/', import.meta.url);
const ler = (p) => fs.readFileSync(new URL('../../' + p, import.meta.url), 'utf8');
function d1() {
  const db = new DatabaseSync(':memory:');
  for (const f of fs.readdirSync(PASTA).filter((n) => n.endsWith('.sql')).sort()) db.exec(fs.readFileSync(new URL(f, PASTA), 'utf8'));
  db.prepare("INSERT INTO usuarios (id, usuario, nome, senha_hash, papel) VALUES (1, 'quem', 'Quem Publica', 'x', 'admin')").run();
  const norm = (a) => a.map((v) => (v === undefined ? null : v));
  const prep = (sql) => {
    let args = [];
    const st = {
      sql, get args() { return args; },
      bind(...a) { args = norm(a); return st; },
      async first() { return db.prepare(sql).get(...args) ?? null; },
      async all() { return { results: db.prepare(sql).all(...args) }; },
      async run() { const r = db.prepare(sql).run(...args); return { meta: { changes: Number(r.changes) } }; },
    };
    return st;
  };
  const batch = async (sts) => {
    db.exec('BEGIN');
    try {
      const out = sts.map((s) => (/\bRETURNING\b|^\s*SELECT/i.test(s.sql) ? { results: db.prepare(s.sql).all(...s.args) }
        : (db.prepare(s.sql).run(...s.args), { results: [] })));
      db.exec('COMMIT');
      return out;
    } catch (e) { db.exec('ROLLBACK'); throw e; }
  };
  return { db, DB: { prepare: prep, batch } };
}
async function comBanco(responder, fn) {
  const original = globalThis.fetch, chamadas = [];
  globalThis.fetch = async (url, op) => {
    const f = String(url).split('/rpc/')[1], corpo = JSON.parse(op.body || '{}');
    chamadas.push([f, corpo]);
    const r = responder(f, corpo);
    return r === null ? new Response('{"code":"exceed_egress_quota"}', { status: 402 }) : new Response(JSON.stringify(r), { status: 200 });
  };
  try { await fn(chamadas); } finally { globalThis.fetch = original; }
}
const ENV = (DB) => ({ SUPABASE_URL: 'https://banco.exemplo', SUPABASE_KEY: 'chave', DB });
// linha de lote [fonte, A..AV]: data (E) na posição 5, placa (F) 6, motorista (L) 12, combustível (N) 14, litros (O) 15, hodômetro (Q) 17
function linha(placa, serial, hodo, litros = 100) {
  const l = Array(49).fill(null);
  l[0] = 'VIBRA'; l[5] = serial; l[6] = placa; l[12] = 'MOTORISTA TESTE'; l[14] = 'DIESEL S-10 COMUM'; l[15] = litros; l[16] = 6.5; l[17] = hodo; l[20] = litros * 6.5;
  return l;
}
function lote(db, linhas, espera = 1, origem = 'consolidador') {
  return db.prepare(`INSERT INTO consolidador_lotes (usuario_id, usuario_nome, resumo, linhas, chaves, espera) VALUES (1, 'Quem', ?, ?, '[]', ?) RETURNING id`)
    .get(JSON.stringify({ origem, total: linhas.length }), JSON.stringify(linhas), espera).id;
}
function correcao(db, linhaBase, espera = 1) {
  return db.prepare(`INSERT INTO alteracoes_base_copia (usuario_id, usuario_nome, linha, placa, data, acao, celulas, antes, espera)
    VALUES (1, 'Quem', ?, 'ABC1D23', 46356.5, 'editar', '{"Q":1000}', '{}', ?) RETURNING id`).get(linhaBase, espera).id;
}
async function sessao(db) {
  db.prepare('INSERT INTO sessoes (token_hash, usuario_id, expira_em) VALUES (?, 1, ?)').run(await sha256('tok'), Math.floor(Date.now() / 1000) + 3600);
  return (rota, metodo = 'GET', corpo) => new Request('https://portal.test' + rota, { method: metodo,
    headers: { Cookie: 'sessao=tok', 'Content-Type': 'application/json', Origin: 'https://portal.test' }, body: corpo === undefined ? undefined : JSON.stringify(corpo) });
}
const okBanco = (f) => (f === 'gestao_aplicar_lote' ? { ok: true, inseridas: 1, ignoradas: 0 } : f === 'gestao_aplicar_alteracao' ? { ok: true, acao: 'editar' }
  : f === 'gestao_nuvem_modo' ? 'desligado' : f === 'gestao_painel_publicar' ? { ok: true, ate: '2026-11-30', pendente: true } : { ate: '2026-11-29', pendente: false });

test('sem pedido de publicação: o que espera (espera = 1) não vai ao banco; o resto (bomba interna, automáticas) vai na hora', async () => {
  const { db, DB } = d1();
  const l1 = lote(db, [linha('ABC1D23', 46356.3, 1000)]);
  const lb = lote(db, [linha('BOM1B11', 46356.4, 50)], 0, 'bomba-interna');
  const a1 = correcao(db, 10), a0 = correcao(db, 11, 0);
  await comBanco(okBanco, async (chamadas) => {
    const r = await aplicarPendentes(ENV(DB));
    assert.equal(r.aplicados, 2);
    assert.deepEqual(chamadas.filter(([f]) => f.startsWith('gestao_aplicar')).map(([f]) => f), ['gestao_aplicar_lote', 'gestao_aplicar_alteracao']);
  });
  const no = (t, id) => db.prepare(`SELECT banco_aplicado_em FROM ${t} WHERE id = ?`).get(id).banco_aplicado_em;
  assert.equal(no('consolidador_lotes', l1), null);
  assert.ok(no('consolidador_lotes', lb));
  assert.equal(no('alteracoes_base_copia', a1), null);
  assert.ok(no('alteracoes_base_copia', a0));
});

test('Publicar: grava só o que existia no clique (excluídos ficam de fora), publica e apaga o pedido; banco fora do ar = erro e nada muda', async () => {
  const { db, DB } = d1();
  const pedir = await sessao(db);
  const env = ENV(DB);
  const l1 = lote(db, [linha('ABC1D23', 46356.3, 1000), null, linha('XYZ9A99', 46356.6, 2000)]);
  const vazio = lote(db, [null]);
  correcao(db, 10);
  // banco fora do ar: erro, sem pedido anotado
  await comBanco(() => null, async () => {
    const r = await Publicar.onRequestPost({ request: pedir('/api/abastecimentos/publicar', 'POST', {}), env });
    assert.equal(r.status, 502);
    assert.match((await r.json()).erro, /fora do ar/);
  });
  assert.equal(db.prepare('SELECT count(*) n FROM publicacao_pedido').get().n, 0);
  assert.equal(db.prepare('SELECT count(*) n FROM consolidador_lotes WHERE banco_aplicado_em IS NULL').get().n, 2);
  // GET mostra o que espera, mesmo sem banco
  await comBanco(() => null, async () => {
    const j = await (await Publicar.onRequestGet({ request: pedir('/api/abastecimentos/publicar'), env })).json();
    assert.equal(j.bancoFora, true);
    assert.deepEqual(j.fila, { lotes: 2, linhas: 2, correcoes: 1 });   // as excluídas (null) não contam
  });
  // banco no ar: grava tudo e publica
  await comBanco(okBanco, async (chamadas) => {
    const r = await Publicar.onRequestPost({ request: pedir('/api/abastecimentos/publicar', 'POST', {}), env });
    assert.equal(r.status, 200);
    const lotes = chamadas.filter(([f]) => f === 'gestao_aplicar_lote');
    assert.equal(lotes.length, 1, 'o lote só com excluídos não vai ao banco');
    assert.deepEqual(lotes[0][1].p_linhas.map((x) => x[6]), ['ABC1D23', 'XYZ9A99']);
    assert.equal(chamadas.filter(([f]) => f === 'gestao_aplicar_alteracao').length, 1);
    assert.deepEqual(chamadas.find(([f]) => f === 'gestao_painel_publicar')[1], { p_usuario: 'Quem Publica' });
  });
  assert.equal(db.prepare('SELECT count(*) n FROM publicacao_pedido').get().n, 0);
  assert.match(db.prepare('SELECT banco_mensagem m FROM consolidador_lotes WHERE id = ?').get(vazio).m, /todos excluídos/);
  assert.ok(db.prepare('SELECT banco_aplicado_em b FROM consolidador_lotes WHERE id = ?').get(l1).b);
});

test('pedido de publicação: o que chegou depois do clique fica para a próxima; a varredura termina e publica', async () => {
  const { db, DB } = d1();
  const env = ENV(DB);
  const antes = lote(db, [linha('ABC1D23', 46356.3, 1000)]);
  db.prepare("INSERT INTO publicacao_pedido (id, pedido_em, por, ate_lote, ate_alteracao) VALUES (1, '2026-12-01T13:00:00Z', 'Quem', ?, 0)").run(antes);
  const depois = lote(db, [linha('XYZ9A99', 46356.6, 2000)]);
  await comBanco(okBanco, async (chamadas) => {
    const r = await seguirPublicacao(env);
    assert.equal(r.publicado, true);
    assert.equal(chamadas.filter(([f]) => f === 'gestao_painel_publicar').length, 1);
  });
  assert.ok(db.prepare('SELECT banco_aplicado_em b FROM consolidador_lotes WHERE id = ?').get(antes).b);
  assert.equal(db.prepare('SELECT banco_aplicado_em b FROM consolidador_lotes WHERE id = ?').get(depois).b, null);
  // sem pedido, nada mais acontece
  await comBanco(okBanco, async (chamadas) => {
    assert.deepEqual(await seguirPublicacao(env), { pedido: false });
    assert.equal(chamadas.length, 0);
  });
});

test('Editar abastecimentos: os lotes que esperam aparecem e a correção muda o próprio lote, quantas vezes for preciso', async () => {
  const { db, DB } = d1();
  const pedir = await sessao(db);
  const env = ENV(DB);
  const id = lote(db, [linha('ABC1D23', 46356.3, 1000), linha('XYZ9A99', 46356.6, 2000)]);
  lote(db, [linha('BOM1B11', 46356.4, 50)], 0, 'bomba-interna');   // bomba interna não aparece como "esperando"
  const g = await (await BaseCopia.onRequestGet({ request: pedir('/api/base-copia'), env })).json();
  assert.deepEqual(g.lotes.map((l) => [l.id, l.linhas.length]), [[id, 2]]);
  const L = (pos) => -(id * BaseCopia.LINHA_LOTE + pos);
  const salvar = (itens) => BaseCopia.onRequestPost({ request: pedir('/api/base-copia', 'POST', { itens }), env });
  // hodômetro e motorista do primeiro; exclui o segundo; corrige uma linha que já está no banco
  let r = await salvar([
    { linha: L(0), placa: 'ABC1D23', data: 46356.3, acao: 'editar', celulas: { Q: 1111, L: 'OUTRO MOTORISTA' }, antes: { Q: 1000 } },
    { linha: L(1), placa: 'XYZ9A99', data: 46356.6, acao: 'excluir', celulas: {}, antes: {} },
    { linha: 25, placa: 'ABC1D23', data: 46350.2, acao: 'editar', celulas: { R: 400 }, antes: { R: 300 } },
  ]);
  assert.equal(r.status, 201);
  const lt = db.prepare('SELECT linhas, chaves, resumo FROM consolidador_lotes WHERE id = ?').get(id);
  let ls = JSON.parse(lt.linhas);
  assert.equal(ls[0][17], 1111);
  assert.equal(ls[0][12], 'OUTRO MOTORISTA');
  assert.equal(ls[1], null);
  assert.deepEqual(JSON.parse(lt.chaves), [['ABC1D23§1111§DIESEL S-10 COMUM', 46356.3]]);
  assert.equal(JSON.parse(lt.resumo).editadoPor, 'Quem Publica');
  const alt = db.prepare('SELECT linha, espera FROM alteracoes_base_copia').all();
  assert.deepEqual(alt.map((a) => ({ ...a })), [{ linha: 25, espera: 1 }]);
  // de novo: troca a placa do mesmo abastecimento
  r = await salvar([{ linha: L(0), placa: 'ABC1D23', data: 46356.3, acao: 'editar', celulas: { F: 'ABC1D24' }, antes: {} }]);
  assert.equal(r.status, 201);
  ls = JSON.parse(db.prepare('SELECT linhas FROM consolidador_lotes WHERE id = ?').get(id).linhas);
  assert.equal(ls[0][6], 'ABC1D24');
  // excluído ou placa desatualizada: recusa
  r = await salvar([{ linha: L(1), placa: 'XYZ9A99', data: 46356.6, acao: 'editar', celulas: { Q: 1 }, antes: {} }]);
  assert.equal(r.status, 409);
  // lote já gravado no banco: recusa
  db.prepare("UPDATE consolidador_lotes SET banco_aplicado_em = '2026-12-01T13:00:00Z' WHERE id = ?").run(id);
  r = await salvar([{ linha: L(0), placa: 'ABC1D24', data: 46356.3, acao: 'editar', celulas: { Q: 2 }, antes: {} }]);
  assert.equal(r.status, 409);
});

test('quem cria lote e correção marca espera = 1; a tela usa as linhas dos lotes e o Publicar segue pela varredura', () => {
  assert.match(ler('functions/api/consolidador/lotes.js'), /INSERT INTO consolidador_lotes \(usuario_id, usuario_nome, resumo, linhas, chaves, espera\) VALUES \(\?, \?, \?, \?, \?, 1\)/);
  assert.match(ler('functions/api/sync/cartoes-api/lote.js'), /chaves, espera\) VALUES \(\?, \?, \?, \?, \?, 1\)/);
  assert.match(ler('functions/api/bomba/abastecimentos.js'), /INSERT INTO consolidador_lotes \(usuario_id, usuario_nome, resumo, linhas, chaves\) VALUES/);   // bomba: na hora
  assert.match(ler('functions/api/sync/banco/aplicar.js'), /seguirPublicacao\(env\)/);
  const tela = ler('public/gestao/paginas/abastecimentos.js');
  assert.match(tela, /linhas\.push\(\.\.\.linhasDosLotes\(\)\)/);
  assert.match(tela, /const LINHA_LOTE = 100000;/);
  assert.equal(BaseCopia.LINHA_LOTE, 100000);
  assert.equal(BaseCopia.posColuna('Q'), 17);
  assert.equal(BaseCopia.posColuna('AB'), 28);
});
