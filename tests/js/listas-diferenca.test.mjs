// Listas por diferença (30/11/2026, pedido do usuário: "não faz sentido baixar toda uma lista para alterar uma informação").
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { juntarDiferenca } from '../../public/gestao/lib/listas.js';
import { geradoDoBanco } from '../../lib/dados-painel.js';

const base = {
  versao: 'v1', geradoEm: 'g1', linhas: 3, seq: 10, datamax: 3, fontes: [{ arquivo: 'banco', linhas: 3, novas: 3 }],
  dic: { placa: ['AAA1A11', 'BBB2B22'], mot: ['JOAO', 'MARIA'] }, veiculos: [['x'], ['y']],
  col: { id: [1, 2, 3], linha: [1, 2, 3], dt: [1, 2, 3], placa: [0, 1, 0], mot: [0, 1, 0], v: [0, 1, 0], litros: [10, 20, 30] },
};
const delta = {   // linha 2 alterada (motorista novo), linha 3 saiu, linha 4 nova; dicionário próprio
  versao: 'v2', geradoEm: 'g2', linhas: 2, seq: 15, desde: 10, excluidos: [3], datamax: 4,
  dic: { placa: ['BBB2B22', 'CCC3C33'], mot: ['PEDRO', 'JOAO'] }, veiculos: [['z'], ['y']],
  col: { id: [2, 4], linha: [2, 4], dt: [2, 4], placa: [0, 1], mot: [0, 1], v: [1, 0], litros: [21, 40] },
};
const decod = (L) => L.col.id.map((_, i) => ({ id: L.col.id[i], linha: L.col.linha[i], placa: L.dic.placa[L.col.placa[i]], mot: L.dic.mot[L.col.mot[i]],
  v: L.veiculos[L.col.v[i]], litros: L.col.litros[i] }));

test('junta a cópia guardada com a diferença: alteradas trocam, excluídas saem, novas entram na ordem da linha', () => {
  const r = juntarDiferenca({ base, delta });
  assert.deepEqual(decod(r), [
    { id: 1, linha: 1, placa: 'AAA1A11', mot: 'JOAO', v: ['x'], litros: 10 },
    { id: 2, linha: 2, placa: 'BBB2B22', mot: 'PEDRO', v: ['y'], litros: 21 },
    { id: 4, linha: 4, placa: 'CCC3C33', mot: 'JOAO', v: ['z'], litros: 40 },
  ]);
  assert.equal(r.linhas, 3); assert.equal(r.versao, 'v2'); assert.equal(r.geradoEm, 'g2'); assert.equal(r.seq, 15);
  assert.equal(r.datamax, 4); assert.deepEqual(r.fontes, [{ arquivo: 'banco', linhas: 3, novas: 3 }]);
  assert.ok(!('excluidos' in r) && !('desde' in r));
  assert.deepEqual(r.dic.placa.slice(0, 2), ['AAA1A11', 'BBB2B22'], 'os números da base continuam valendo');
});

test('lista inteira passa como veio; sem diferença fica a cópia; cópia sem id (formato antigo) não junta', () => {
  assert.equal(juntarDiferenca(base), base);
  assert.equal(juntarDiferenca({ base, delta: null }), base);
  const semId = { ...base, col: { ...base.col, id: undefined } };
  assert.equal(juntarDiferenca({ base: semId, delta }), semId);
});

function kvFalso(inicial = {}) {
  const dados = { ...inicial }, gravados = [];
  return {
    gravados,
    getWithMetadata: async (k) => (dados[k] ? { value: dados[k].value, metadata: dados[k].metadata } : { value: null, metadata: null }),
    get: async () => null,
    put: async (k, value, o) => { dados[k] = { value, metadata: o && o.metadata }; gravados.push(k); },
  };
}
function bancoFalso(respostas) {
  const chamadas = [];
  globalThis.fetch = async (url, o) => {
    const f = String(url).split('/rpc/')[1]; chamadas.push(f);
    const corpo = respostas[f] ? respostas[f](JSON.parse(o.body)) : null;
    return new Response(typeof corpo === 'string' ? corpo : JSON.stringify(corpo), { status: 200 });
  };
  return chamadas;
}
const texto = async (c) => (typeof c === 'string' ? c : new Response(c).text());

test('portal: sem cópia baixa a lista inteira uma vez e guarda com o seq', async () => {
  const f0 = globalThis.fetch;
  try {
    const chamadas = bancoFalso({ gestao_dados_gerados_versao: () => ({ versao: '2', seq: 20 }), gestao_dados_gerados: () => '{"inteira":1}' });
    const DADOS = kvFalso();
    const r = await geradoDoBanco({ SUPABASE_URL: 'https://x', SUPABASE_KEY: 'k', DADOS }, 'base-copia');
    assert.equal(await texto(r.corpo), '{"inteira":1}');
    assert.deepEqual(chamadas, ['gestao_dados_gerados_versao', 'gestao_dados_gerados']);
    assert.deepEqual(DADOS.gravados, ['base-copia-nuvem']);
  } finally { globalThis.fetch = f0; }
});

test('portal: com cópia recente baixa só a diferença e entrega {base, delta}; na segunda vez nem a diferença', async () => {
  const f0 = globalThis.fetch;
  try {
    const chamadas = bancoFalso({ gestao_dados_gerados_versao: () => ({ versao: '2', seq: 20 }),
      gestao_dados_gerados_delta: (a) => { assert.equal(a.p_desde, 10); return '{"d":1}'; } });
    const DADOS = kvFalso({ 'base-copia-nuvem': { value: '{"b":1}', metadata: { etag: '"b1"', seq: 10, em: Date.now() } } });
    const env = { SUPABASE_URL: 'https://x', SUPABASE_KEY: 'k', DADOS };
    const r = await geradoDoBanco(env, 'base-copia');
    assert.equal(r.etag, '"b2"');
    assert.deepEqual(JSON.parse(await texto(r.corpo)), { base: { b: 1 }, delta: { d: 1 } });
    assert.ok(!chamadas.includes('gestao_dados_gerados'), 'a lista inteira não é baixada');
    const r2 = await geradoDoBanco(env, 'base-copia');
    assert.deepEqual(JSON.parse(await texto(r2.corpo)), { base: { b: 1 }, delta: { d: 1 } });
    assert.equal(chamadas.filter((c) => c === 'gestao_dados_gerados_delta').length, 1, 'diferença guardada por versão');
  } finally { globalThis.fetch = f0; }
});

test('portal: cópia com mais de 20 h é refeita inteira', async () => {
  const f0 = globalThis.fetch;
  try {
    const chamadas = bancoFalso({ gestao_dados_gerados_versao: () => ({ versao: '2', seq: 20 }), gestao_dados_gerados: () => '{"inteira":2}' });
    const DADOS = kvFalso({ 'base-copia-nuvem': { value: '{"b":1}', metadata: { etag: '"b1"', seq: 10, em: Date.now() - 21 * 3600e3 } } });
    const r = await geradoDoBanco({ SUPABASE_URL: 'https://x', SUPABASE_KEY: 'k', DADOS }, 'base-copia');
    assert.equal(await texto(r.corpo), '{"inteira":2}');
    assert.ok(!chamadas.includes('gestao_dados_gerados_delta'));
  } finally { globalThis.fetch = f0; }
});

test('todas as leituras das listas passam pela junção (navegador e nuvem)', () => {
  const ler = (p) => fs.readFileSync(new URL('../../' + p, import.meta.url), 'utf8');
  for (const p of ['public/gestao/lib/base-copia.js', 'public/gestao/lib/notificacao.js', 'public/gestao/paginas/abastecimentos.js', 'public/gestao/paginas/bomba-abastecimento.js',
    'public/gestao/paginas/bomba-estoque.js', 'public/gestao/paginas/conferencia-cartoes.js', 'public/gestao/paginas/consolidador.js', 'supabase/functions/notificacoes-push/index.ts']) {
    assert.match(ler(p), /juntarDiferenca/, p);
  }
  assert.match(ler('supabase/functions/_shared/nuvem.ts'), /export const gerado = async \(nome: string\) => juntarDiferenca\(await portal\('GET', '\/api\/sync\/push\/arquivo\?nome=' \+ nome\)\);/);
});
