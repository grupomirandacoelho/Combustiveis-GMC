// Controle de Hodômetro (01/12/2026; usuário: "Alguns carros como o HFD9565 já viraram o hodômetro (mais de 1 milhão de KM), faça com que isso
// seja ligado ao KM do carro. Pra isso crie uma tela nova [...] "Controle de Hodômetro", coloca no grupo operacional e nele vou poder editar
// os KM's e "virar" esse KM após o 1 milhão") e os outros ajustes do mesmo pedido (busca e lápis nas preventivas, modelo de cada placa).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { kmReal, ajustesPorPlaca, textoAjuste, vale, quedaDeVirada } from '../../public/gestao/lib/hodometro.js';
import { sha256 } from '../../lib/auth.js';
import { CATALOGO, USAM_DADOS } from '../../lib/permissoes.js';
import * as Hodo from '../../functions/api/hodometro.js';

const ler = (p) => fs.readFileSync(new URL('../../' + p, import.meta.url), 'utf8');

test('KM real: virada soma 1 milhão (no dia, só nas leituras já baixas); ajuste soma o valor desde o dia', () => {
  const virada = { placa: 'HFD9565', dia: 100, km: 1000000 }, antiga = { placa: 'X', dia: 100 };   // sem km = virada (como antes da 0042)
  assert.equal(kmReal(158596, 200, [virada]), 1158596);
  assert.equal(kmReal(998000, 100, [virada]), 998000, 'no dia da virada, a leitura alta ainda é do primeiro milhão');
  assert.equal(kmReal(1200, 100, [virada]), 1001200);
  assert.equal(kmReal(158596, 99, [virada]), 158596);
  assert.equal(kmReal(10, 300, [antiga]), 1000010);
  const ajuste = { dia: 150, km: 350000 };
  assert.equal(vale(ajuste, 150, 999999), true);
  assert.equal(kmReal(20000, 200, [virada, ajuste]), 1370000);
  assert.equal(kmReal(20000, 200, [{ dia: 150, km: -5000 }]), 15000);
  const m = ajustesPorPlaca([{ placa: 'hfd-9565', dia: 120, km: 1000000 }, { placa: 'HFD9565', dia: 50, km: 300 }]);
  assert.deepEqual(m.get('HFD9565').map((a) => a.dia), [50, 120]);
  assert.equal(textoAjuste(virada), 'virou 1 milhão');
  assert.equal(textoAjuste({ km: 350000 }), '+350.000 km');
  assert.equal(textoAjuste({ km: -12000 }), '−12.000 km');
});

test('virada x digitação errada: só é virada quando as leituras de antes da queda também estavam altas', () => {
  const h = (...v) => v.map((hodometro) => ({ hodometro }));
  assert.equal(quedaDeVirada(h(999461, 999697, 195), 2), true);           // OQW8485
  assert.equal(quedaDeVirada(h(999459, 81), 1), true);                    // só uma leitura antes
  assert.equal(quedaDeVirada(h(76565, 902985, 78229), 2), false);         // TCJ2F69: pico digitado errado
  assert.equal(quedaDeVirada(h(93688, 999999, 90370), 2), false);         // SIE2E14
  assert.equal(quedaDeVirada(h(500000, 480000), 1), false);
});

const PASTA = new URL('../../migrations/', import.meta.url);
async function portal() {
  const db = new DatabaseSync(':memory:');
  for (const f of fs.readdirSync(PASTA).filter((n) => n.endsWith('.sql')).sort()) db.exec(fs.readFileSync(new URL(f, PASTA), 'utf8'));
  db.prepare("INSERT INTO usuarios (id, usuario, nome, senha_hash, papel, permissoes) VALUES (1, 'adm', 'Gestor', 'x', 'admin', '[]'), (2, 'ver', 'Consulta', 'x', 'gestor', '[\"controle-hodometro\"]')").run();
  for (const [t, u] of [['tadm', 1], ['tver', 2]]) db.prepare('INSERT INTO sessoes (token_hash, usuario_id, expira_em) VALUES (?, ?, ?)').run(await sha256(t), u, Math.floor(Date.now() / 1000) + 3600);
  const prep = (sql) => {
    let a = [];
    const st = { bind(...x) { a = x.map((v) => (v === undefined ? null : v)); return st; },
      async first() { return db.prepare(sql).get(...a) ?? null; }, async all() { return { results: db.prepare(sql).all(...a) }; },
      async run() { const r = db.prepare(sql).run(...a); return { meta: { changes: Number(r.changes) } }; } };
    return st;
  };
  const env = { DB: { prepare: prep } };
  const pedir = async (tok, corpo) => {
    const req = new Request('https://portal.test/api/hodometro', { method: corpo ? 'POST' : 'GET', headers: { Cookie: 'sessao=' + tok, 'Content-Type': 'application/json' },
      body: corpo ? JSON.stringify(corpo) : undefined });
    const r = await (corpo ? Hodo.onRequestPost : Hodo.onRequestGet)({ request: req, env });
    return { status: r.status, j: await r.json() };
  };
  return { db, pedir };
}

test('rota: virar, ajustar, remover; um ajuste por placa e dia; quem só consulta não grava', async () => {
  const { db, pedir } = await portal();
  assert.equal((await pedir('tver', { acao: 'virar', placa: 'HFD9565', dia: 20000 })).status, 403);
  assert.equal((await pedir('tver')).status, 200);
  let r = await pedir('tadm', { acao: 'virar', placa: 'hfd-9565', dia: 20000, motivo: 'passou de 999.999' });
  assert.equal(r.status, 200);
  assert.deepEqual(r.j.ajustes.map((a) => [a.placa, a.dia, a.km, a.motivo]), [['HFD9565', 20000, 1000000, 'passou de 999.999']]);
  assert.equal((await pedir('tadm', { acao: 'ajustar', placa: 'HFD9565', dia: 20000, km: 500 })).status, 409, 'mesmo dia');
  assert.equal((await pedir('tadm', { acao: 'ajustar', placa: 'HFD9565', dia: 20100, km: 0 })).status, 400);
  assert.equal((await pedir('tadm', { acao: 'ajustar', placa: 'HFD9565', dia: 20100, km: 1000000 })).status, 400);
  r = await pedir('tadm', { acao: 'ajustar', placa: 'HFD9565', dia: 20100, km: -1500, motivo: 'painel trocado' });
  assert.deepEqual(r.j.ajustes.map((a) => a.km), [1000000, -1500]);
  // a preventiva aparece para o aviso "pode ter virado"
  db.exec("INSERT INTO manut_planos (id, nome) VALUES (1, 'P1'); INSERT INTO manut_plano_itens (id, plano_id, seq, km) VALUES (1, 1, 'SEQ 001', 15000);" +
    "INSERT INTO manut_veiculos (placa, plano_id) VALUES ('HFD9565', 1); INSERT INTO manut_revisoes (placa, item_id, ciclo, km_previsto, estado) VALUES ('HFD9565', 1, 6, 1175000, 'prevista');");
  assert.equal((await pedir('tadm')).j.preventiva.HFD9565, 1175000);
  r = await pedir('tadm', { acao: 'remover', placa: 'HFD9565', dia: 20100 });
  assert.deepEqual(r.j.ajustes.map((a) => a.dia), [20000]);
});

test('menu Operacional, permissões e ligações: Consulta de KM e preventivas usam o KM real; busca, lápis e modelo nas preventivas', () => {
  const menu = ler('public/gestao/index.html');
  assert.match(menu, /#\/consulta-km[\s\S]*?<a href="#\/controle-hodometro" data-rota="controle-hodometro">[\s\S]*?Controle de Hodômetro/);
  const op = CATALOGO.find((g) => g.grupo === 'Operacional').itens.map((i) => i.id);
  assert.ok(op.includes('controle-hodometro') && op.includes('controle-hodometro-editar'));
  assert.ok(USAM_DADOS.includes('controle-hodometro'));
  assert.match(ler('public/gestao/gestao.js'), /'controle-hodometro': \{\s*titulo: 'Controle de Hodômetro'/);
  const km = ler('public/gestao/dashboards/consulta-km.js');
  assert.match(km, /const corrido = \(l\) => kmReal\(l\.hodometro, l\.dia, vs\);/);
  assert.doesNotMatch(km, /MILHAO \* vs\.filter/);
  assert.match(ler('functions/api/manutencao/index.js'), /SELECT placa, dia, km FROM km_viradas/);
  const prev = ler('public/gestao/paginas/manutencao-preventivas.js');
  assert.match(prev, /kmAtualPorPlaca\(dados \? dados\.linhas : \[\], info\.ajustes\)/);
  assert.match(prev, /id="mp-busca"/);
  assert.match(prev, /rot: 'Editar', v: null/);
  assert.match(prev, /\{ id: 'modelo', rot: 'Modelo'/);
  // sem rolagem lateral e com rolagem própria, como o Editar abastecimentos (01/12/2026)
  assert.match(prev, /class="tabela-rolagem mn-rolagem"/);
  assert.doesNotMatch(prev, /rot: 'Última feita'/);
  const css = ler('public/gestao/gestao.css');
  assert.match(css, /\.mn-rolagem\{max-height:min\(70vh,760px\);overflow-y:auto;overflow-x:hidden;/);
  assert.match(css, /table\.mn-tabela\{table-layout:fixed;width:100%;/);
  assert.match(css, /table\.mn-tabela thead th\{position:sticky;top:0;/);
  // as duas listas dos Planos de preventiva também (01/12/2026)
  const planos = ler('public/gestao/paginas/manutencao-planos.js');
  assert.match(planos, /<div class="tabela-rolagem mn-rolagem"><table class="dados mn-tabela" id="mpl-planos">/);
  assert.match(planos, /<div class="tabela-rolagem mn-rolagem"><table class="dados mn-tabela" id="mpv-placas">/);
  assert.match(css, /#mpl-planos th:nth-child\(1\)\{width:170px;\}/);
  assert.match(css, /#mpv-placas th:nth-child\(8\)\{width:150px;\}/);
  assert.match(ler('scripts/manutencao_modelos.py'), /'Nome do Bem'/);
});

test('Consulta de KM e Controle de Hodômetro sem os quadros de resumo no topo', () => {
  // usuário (01/12/2026): "Pode tirar esses blocos de informação, ficam em Consulta de KM e em Controle de Hodometro"
  const km = fs.readFileSync('public/gestao/dashboards/consulta-km.js', 'utf8');
  assert.doesNotMatch(km, /km-resumo|Com leitura nos últimos 30 dias|Leituras para conferir/);
  assert.match(km, /id="km-conta"/);
  const ho = fs.readFileSync('public/gestao/paginas/controle-hodometro.js', 'utf8');
  assert.doesNotMatch(ho, /ho-resumo|Hodômetro de cada placa|Placas com hodômetro/);
  assert.match(ho, /id="ho-conta"/);
  assert.match(ho, /value="milhao">Acima de 1 milhão/);
});