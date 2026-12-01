// Manutenção preventiva (01/12/2026; usuário: "Oque vamos fazer é jogar esse controle para o portal [...] Faça um grupo chamado
// "Manutenção" e coloque essas telas nesse grupo"; decisões: "Portal já, banco depois", aviso de 5.000 km (8.160 e MB 1634: 1.500,
// editável), "A equipe de manutenção" registra, "Sim, importar tudo"). Regras das revisões (lib/manutencao.js), a rota /api/manutencao
// num SQLite com todas as migrações e o menu.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { SITUACOES, revisoesDaPlaca, resumoDaPlaca, situacao, kmAtualPorPlaca, feitaDepois, rotuloItem } from '../../public/gestao/lib/manutencao.js';
import { sha256 } from '../../lib/auth.js';
import { CATALOGO, USAM_DADOS } from '../../lib/permissoes.js';
import * as Manut from '../../functions/api/manutencao/index.js';

const ler = (p) => fs.readFileSync(new URL('../../' + p, import.meta.url), 'utf8');
// plano como o "28.480 Meteor" da planilha: SEQ 000 aos 5 mil (só na 1ª volta) e um ciclo de 100 mil
const METEOR = { id: 1, nome: '28.480 Meteor', aviso_km: 5000, itens: [
  { id: 10, seq: 'SEQ 000', km: 5000, so_primeira: true },
  { id: 11, seq: 'SEQ 001', km: 25000 }, { id: 12, seq: 'SEQ 002', km: 50000 }, { id: 13, seq: 'SEQ 001', km: 75000 }, { id: 14, seq: 'SEQ 003', km: 100000 },
] };

test('revisões da placa: as guardadas e as seguintes pelo plano, com o deslocamento da placa e sem repetir o SEQ 000', () => {
  // placa com o km previsto 10 mil depois do plano (como na planilha, depois de um motor refeito)
  const guardadas = [
    { id: 1, item_id: 11, ciclo: 0, km_previsto: 25000, estado: 'realizada', km_realizado: 26252 },
    { id: 2, item_id: 12, ciclo: 0, km_previsto: 60000, estado: 'prevista' },
  ];
  const l = revisoesDaPlaca(METEOR, { placa: 'OPP5A18' }, guardadas, 62000);
  assert.deepEqual(l.slice(0, 2).map((r) => [r.item.seq, r.km_previsto, r.virtual]), [['SEQ 001', 25000, false], ['SEQ 002', 60000, false]]);
  // depois da última guardada (SEQ 002 com +10 mil): 85 mil, 110 mil, e na 2ª volta não volta o SEQ 000
  assert.deepEqual(l.slice(2, 5).map((r) => [r.item.seq, r.ciclo, r.km_previsto]), [['SEQ 001', 0, 85000], ['SEQ 003', 0, 110000], ['SEQ 001', 1, 135000]]);
  assert.ok(!l.some((r) => r.virtual && r.item.seq === 'SEQ 000'));
  assert.ok(l[l.length - 1].km_previsto > 62000 + 100000, 'vai um ciclo além do km atual');
  assert.equal(feitaDepois(l[0]), true);
  // sem nada guardado: começa no km de início
  const nova = revisoesDaPlaca(METEOR, { placa: 'TEA4J89', km_inicio: 40000 }, [], 41000);
  assert.deepEqual(nova.slice(0, 2).map((r) => r.km_previsto), [50000, 75000]);
  const zero = revisoesDaPlaca(METEOR, { placa: 'TEA4J89' }, [], 1200);
  assert.deepEqual(zero.slice(0, 2).map((r) => [r.item.seq, r.km_previsto]), [['SEQ 000', 5000], ['SEQ 001', 25000]]);
});

test('situação pelo km atual e o aviso do plano; resumo da placa para o acompanhamento', () => {
  const r = { km_previsto: 100000, estado: 'prevista' };
  assert.equal(situacao(r, 90000, 5000), 'futura');
  assert.equal(situacao(r, 95000, 5000), 'proxima');
  assert.equal(situacao(r, 98600, 1500), 'proxima');
  assert.equal(situacao(r, 98000, 1500), 'futura');
  assert.equal(situacao(r, 100000, 5000), 'vencida');
  assert.equal(situacao(r, null, 5000), 'semkm');
  assert.equal(situacao({ ...r, estado: 'enviada' }, 120000, 5000), 'enviada');
  assert.equal(situacao({ ...r, estado: 'realizada' }, 120000, 5000), 'realizada');
  const res = resumoDaPlaca(METEOR, { placa: 'X' }, [
    { id: 1, item_id: 11, ciclo: 0, km_previsto: 25000, estado: 'realizada', km_realizado: 25100 },
    { id: 2, item_id: 12, ciclo: 0, km_previsto: 50000, estado: 'perdida' },
  ], 77000);
  assert.equal(res.proxima.km_previsto, 75000);
  assert.equal(res.situacao, 'vencida');
  assert.equal(res.faltam, -2000);
  assert.equal(res.ultimaFeita.km_realizado, 25100);
  assert.equal(rotuloItem(METEOR.itens[1], 25000), 'SEQ 001 · 25 mil km');
  // 01/12/2026 (usuário): "Enviada à oficina" passou a se chamar "Adicionado à programação" (o valor gravado continua 'enviada')
  assert.equal(SITUACOES.enviada.rot, 'Adicionado à programação');
});

test('km atual = leitura mais recente de cada placa (não a maior)', () => {
  const m = kmAtualPorPlaca([
    { placa: 'abc-1d23', dia: 100, seg: 10, hodometro: 50000 },
    { placa: 'ABC1D23', dia: 101, seg: 0, hodometro: 49000 },   // leitura mais nova, mesmo que menor
    { placa: 'ABC1D23', dia: 99, seg: 0, hodometro: 0 },
    { placa: 'XYZ9A99', dia: 50, seg: 0, hodometro: null },
  ]);
  assert.deepEqual(m.get('ABC1D23'), { km: 49000, hodometro: 49000, dia: 101, t: 101 * 86400 });
  assert.equal(m.has('XYZ9A99'), false);
  // com a virada de 1 milhão marcada no Controle de Hodômetro (01/12/2026): km real
  const v = kmAtualPorPlaca([{ placa: 'HFD9565', dia: 200, seg: 0, hodometro: 158596 }], [{ placa: 'HFD9565', dia: 100, km: 1000000 }]);
  assert.deepEqual([v.get('HFD9565').km, v.get('HFD9565').hodometro], [1158596, 158596]);
});

// ---------- rota ----------
const PASTA = new URL('../../migrations/', import.meta.url);
async function portal(perms) {
  const db = new DatabaseSync(':memory:');
  for (const f of fs.readdirSync(PASTA).filter((n) => n.endsWith('.sql')).sort()) db.exec(fs.readFileSync(new URL(f, PASTA), 'utf8'));
  db.prepare("INSERT INTO usuarios (id, usuario, nome, senha_hash, papel, permissoes) VALUES (1, 'adm', 'Gestor', 'x', 'admin', '[]'), (2, 'eq', 'Equipe Manutenção', 'x', 'gestor', ?)")
    .run(JSON.stringify(perms || ['manutencao-preventivas', 'manutencao-preventivas-editar']));
  for (const [t, u] of [['tadm', 1], ['teq', 2]]) db.prepare('INSERT INTO sessoes (token_hash, usuario_id, expira_em) VALUES (?, ?, ?)').run(await sha256(t), u, Math.floor(Date.now() / 1000) + 3600);
  const prep = (sql) => {
    let a = [];
    const st = { sql, get args() { return a; }, bind(...x) { a = x.map((v) => (v === undefined ? null : v)); return st; },
      async first() { return db.prepare(sql).get(...a) ?? null; }, async all() { return { results: db.prepare(sql).all(...a) }; },
      async run() { const r = db.prepare(sql).run(...a); return { meta: { changes: Number(r.changes) } }; } };
    return st;
  };
  const batch = async (sts) => {
    db.exec('BEGIN');
    try {
      const o = sts.map((s) => (/\bRETURNING\b|^\s*SELECT/i.test(s.sql) ? { results: db.prepare(s.sql).all(...s.args) } : (db.prepare(s.sql).run(...s.args), { results: [] })));
      db.exec('COMMIT');
      return o;
    } catch (e) { db.exec('ROLLBACK'); throw e; }
  };
  const env = { DB: { prepare: prep, batch } };
  const pedir = async (tok, corpo) => {
    const req = new Request('https://portal.test/api/manutencao', { method: corpo ? 'POST' : 'GET', headers: { Cookie: 'sessao=' + tok, 'Content-Type': 'application/json' },
      body: corpo ? JSON.stringify(corpo) : undefined });
    const r = await (corpo ? Manut.onRequestPost : Manut.onRequestGet)({ request: req, env });
    return { status: r.status, j: await r.json() };
  };
  return { db, pedir };
}

test('rota: plano com revisões e produtos, placa no plano, a equipe registra e só quem configura muda o km previsto', async () => {
  const { db, pedir } = await portal();
  const plano = { nome: 'MB 1634', marca: 'MERCEDES', modelos: '1634', aviso_km: 1500, itens: [
    { seq: 'SEQ 001', km: 10000, produtos: [{ nome: 'Óleo motor 15W40', quantidade: 32, unidade: 'L' }, { nome: 'Filtro de óleo', quantidade: 1, unidade: 'un' }] },
    { seq: 'SEQ 002', km: 20000 }] };
  let r = await pedir('teq', { acao: 'plano', plano });
  assert.equal(r.status, 403, 'a equipe não configura planos');
  r = await pedir('tadm', { acao: 'plano', plano });
  assert.equal(r.status, 200);
  const pid = r.j.id;
  r = await pedir('tadm', { acao: 'veiculo', veiculo: { placa: 'gwi-0h00', plano_id: pid, unidade: 'SA', km_inicio: 390000 } });
  assert.equal(r.status, 200);
  const g = (await pedir('teq')).j;
  assert.deepEqual(g.pode, { registrar: true, configurar: false });
  const it1 = g.planos[0].itens.find((i) => i.km === 10000);
  assert.deepEqual(it1.produtos.map((p) => p.nome), ['Óleo motor 15W40', 'Filtro de óleo']);
  assert.equal(g.veiculos[0].placa, 'GWI0H00');
  // equipe: enviada à oficina, depois realizada (km e data obrigatórios)
  const base = { placa: 'GWI0H00', item_id: it1.id, ciclo: 39, km_previsto: 400000 };
  assert.equal((await pedir('teq', { acao: 'revisao', revisao: { ...base, estado: 'enviada' } })).status, 200);
  assert.equal((await pedir('teq', { acao: 'revisao', revisao: { ...base, estado: 'realizada' } })).status, 400);
  r = await pedir('teq', { acao: 'revisao', revisao: { ...base, km_previsto: 1, estado: 'realizada', km_realizado: 400350, data_realizada: '2026-11-30', observacao: 'ok' } });
  assert.equal(r.status, 200);
  const rev = db.prepare('SELECT * FROM manut_revisoes').get();
  assert.equal(rev.km_previsto, 400000, 'a equipe não muda o km previsto de uma revisão já guardada');
  assert.equal(rev.estado, 'realizada');
  assert.ok(rev.enviada_em, 'guarda quando foi enviada à oficina');
  // quem configura muda o km previsto
  await pedir('tadm', { acao: 'revisao', revisao: { ...base, km_previsto: 405000, estado: 'realizada', km_realizado: 400350, data_realizada: '2026-11-30' } });
  assert.equal(db.prepare('SELECT km_previsto FROM manut_revisoes').get().km_previsto, 405000);
  assert.deepEqual(db.prepare('SELECT acao FROM manut_eventos WHERE placa = ? ORDER BY id').all('GWI0H00').map((e) => e.acao), ['veiculo', 'enviada', 'realizada', 'editada']);
  // revisão de outro plano: recusa
  assert.equal((await pedir('tadm', { acao: 'revisao', revisao: { ...base, item_id: 999, estado: 'enviada' } })).status, 409);
});

test('rota: revisão com registro não sai do plano, km trocados entre revisões gravam, plano com placas não é excluído', async () => {
  const { pedir } = await portal();
  const pid = (await pedir('tadm', { acao: 'plano', plano: { nome: 'Plano P', aviso_km: 5000, itens: [{ seq: 'A', km: 10000 }, { seq: 'B', km: 20000 }] } })).j.id;
  await pedir('tadm', { acao: 'veiculo', veiculo: { placa: 'ABC1D23', plano_id: pid } });
  let p = (await pedir('tadm')).j.planos[0];
  const [a, b] = p.itens;
  // troca os km das duas revisões entre si (UNIQUE plano + km)
  let r = await pedir('tadm', { acao: 'plano', plano: { id: pid, nome: 'Plano P', aviso_km: 5000, itens: [{ ...a, km: 20000 }, { ...b, km: 10000 }] } });
  assert.equal(r.status, 200);
  p = (await pedir('tadm')).j.planos[0];
  assert.deepEqual(p.itens.map((i) => [i.seq, i.km]), [['B', 10000], ['A', 20000]]);
  await pedir('tadm', { acao: 'revisao', revisao: { placa: 'ABC1D23', item_id: a.id, ciclo: 0, km_previsto: 20000, estado: 'perdida' } });
  r = await pedir('tadm', { acao: 'plano', plano: { id: pid, nome: 'Plano P', aviso_km: 5000, itens: [{ ...b, km: 10000 }] } });
  assert.equal(r.status, 409);
  assert.equal((await pedir('tadm', { acao: 'excluir-plano', id: pid })).status, 409);
  assert.equal((await pedir('tadm', { acao: 'plano', plano: { nome: 'Plano P', aviso_km: 5000, itens: [{ seq: 'X', km: 1 }] } })).status, 409, 'nome repetido');
  assert.equal((await pedir('tadm', { acao: 'plano', plano: { nome: 'Plano Q', aviso_km: 5000, itens: [{ seq: 'X', km: 5 }, { seq: 'Y', km: 5 }] } })).status, 400, 'km repetido');
  // remover a placa apaga as revisões dela
  await pedir('tadm', { acao: 'remover-veiculo', placa: 'ABC1D23' });
  assert.equal((await pedir('tadm', { acao: 'excluir-plano', id: pid })).status, 200);
});

test('grupo Manutenção no menu, nas permissões e no carregamento dos abastecimentos; importação com o aviso de 1.500 km', () => {
  const menu = ler('public/gestao/index.html');
  assert.match(menu, /<span>Manutenção<\/span>[\s\S]*?#\/manutencao-preventivas[\s\S]*?#\/manutencao-planos[\s\S]*?data-secao="cadastros"/);
  const g = CATALOGO.find((x) => x.grupo === 'Manutenção');
  assert.deepEqual(g.itens.map((i) => i.id), ['manutencao-preventivas', 'manutencao-preventivas-editar', 'manutencao-planos', 'manutencao-planos-editar']);
  assert.ok(USAM_DADOS.includes('manutencao-preventivas') && USAM_DADOS.includes('manutencao-planos'));
  const rotas = ler('public/gestao/gestao.js');
  assert.match(rotas, /'manutencao-preventivas': \{\s*titulo: 'Acompanhamento de preventivas'/);
  assert.match(rotas, /'manutencao-planos': \{\s*titulo: 'Planos de preventiva'/);
  const imp = ler('scripts/manutencao_importar.py');
  assert.match(imp, /AVISO_ABA = \{'8\.160 - 15\.180 - 19\.320': 1500, 'MB 1634': 1500\}/);
  assert.match(imp, /AVISO_PADRAO = 5000/);
  for (const p of ['paginas/manutencao-preventivas.js', 'paginas/manutencao-planos.js']) assert.doesNotMatch(ler('public/gestao/' + p), /history\.replaceState|confirm\(/, p);
});

test('unidade de cada placa segue o cadastro de placas, com as alterações pendentes por cima', async () => {
  // usuário (01/12/2026): "siga a regra do cadastro dos veiculos para separar as unidades, ou seja, se uma placa X está em uma
  // unidade Y ele precisa estar aparecendo nela nessa tela também"
  const m = Manut.unidadesDoCadastro(
    [{ placa: 'GWI-0H00', unidade: 'FEIRA DE SANTANA' }, { placa: 'abc1d23', unidade: 'SALVADOR' }, { placa: 'XYZ9A99', unidade: '' }],
    [{ acao: 'editar', chave: 'ABC1D23', dados: JSON.stringify({ unidade: 'ITABUNA' }) },
      { acao: 'editar', chave: 'GWI0H00', dados: '{"modelo":"1634"}' },
      { acao: 'adicionar', chave: null, dados: { placa: 'NEW1A11', unidade: 'CAMACARI' } }]);
  assert.equal(m.get('GWI0H00'), 'FEIRA DE SANTANA', 'alteração sem unidade não mexe');
  assert.equal(m.get('ABC1D23'), 'ITABUNA', 'alteração pendente vale por cima');
  assert.equal(m.get('NEW1A11'), 'CAMACARI');
  assert.equal(m.get('XYZ9A99'), null);
  // sem cadastro disponível (sem banco nem KV no teste), fica a unidade da planilha importada
  const { pedir } = await portal();
  const pid = (await pedir('tadm', { acao: 'plano', plano: { nome: 'Plano U', marca: 'MERCEDES', modelos: '1634', aviso_km: 1500, itens: [{ seq: 'SEQ 001', km: 10000 }] } })).j.id;
  await pedir('tadm', { acao: 'veiculo', veiculo: { placa: 'GWI0H00', plano_id: pid, unidade: 'SA' } });
  const v = (await pedir('teq')).j.veiculos[0];
  assert.deepEqual([v.unidade, v.unidade_do_cadastro], ['SA', false]);
  assert.deepEqual((await pedir('teq')).j.unidades_cadastro, {}, 'mapa do cadastro para a placa nova (vazio sem cadastro)');
  assert.match(fs.readFileSync('public/gestao/paginas/manutencao-planos.js', 'utf8'), /if \(v\.unidade_do_cadastro\) \{ f\.unidade\.readOnly = true;/);
});

test('Planos de preventiva: filtro Unidade nas placas e placa nova na unidade do cadastro', () => {
  // usuário (01/12/2026): "Faça o mesmo nos Planos de preventiva"
  const s = fs.readFileSync('public/gestao/paginas/manutencao-planos.js', 'utf8');
  assert.match(s, /<select id="mpv-unidade"><option value="">Todas as unidades<\/option><\/select>/);
  assert.match(s, /\(!filtro\.unidade \|\| \(v\.unidade \|\| SEM_UNIDADE\) === filtro\.unidade\)/);
  assert.match(s, /el\('mpv-unidade'\)\.addEventListener\('change'/);
  assert.match(s, /const cad = info\.unidades_cadastro \|\| \{\};/);
  assert.match(s, /if \(tem\) f\.unidade\.value = cad\[p\] \|\| '';/);
});