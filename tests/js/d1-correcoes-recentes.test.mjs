// D1 (30/11/2026): o portal estourou o limite diário de leituras porque a lista de correções lia a tabela inteira a cada 10 s
// ("estado IN (...) OR criado_em >= ..." não usa índice). Agora: duas partes com índice e a tela consulta a cada 30 s, só visível.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
const ler = (p) => fs.readFileSync(new URL('../../' + p, import.meta.url), 'utf8');

test('listas de correções em duas partes que usam índice (sem OR)', () => {
  for (const [p, tab] of [['functions/api/base-copia/index.js', 'alteracoes_base_copia'], ['functions/api/bomba-interna/index.js', 'alteracoes_bomba'], ['functions/api/locais/index.js', 'alteracoes_locais']]) {
    const s = ler(p);
    assert.doesNotMatch(s, /estado IN \('pendente', 'aguardando'\) OR criado_em/, p);
    assert.match(s, new RegExp("UNION SELECT [^`]+ FROM " + tab + " INDEXED BY idx_" + tab + "_criado WHERE criado_em >= "), p);
    assert.ok(ler('migrations/0038_indices_correcoes_recentes.sql').includes('CREATE INDEX IF NOT EXISTS idx_' + tab + '_criado ON ' + tab + ' (criado_em);'), tab);
  }
});

test('Editar abastecimentos confere as correções a cada 30 s e só com a aba visível', () => {
  const s = ler('public/gestao/paginas/abastecimentos.js');
  assert.match(s, /if \(document\.hidden\) \{ timer = null; document\.addEventListener\('visibilitychange', vigiar, \{ once: true \}\); return; \} conferir\(\); \}, 30 \* 1000\);/);
  assert.doesNotMatch(s, /setTimeout\(conferir, 10 \* 1000\)/);
});
