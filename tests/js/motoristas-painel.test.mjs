// Área do motorista a partir da cópia publicada dos dashboards (02/12/2026; usuário: "Os abastecimentos recentes não estão aparecendo
// para os motoristas"): scripts/motoristas_do_painel.mjs refaz as chaves "painel-motoristas:<grupo>" sem o vigia.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { gerar, grupoDe, chaveNome, GRUPOS } from '../../scripts/painel_motoristas.mjs';
import { ultimoDia } from '../../scripts/motoristas_do_painel.mjs';

test('motoristas do painel: grupos no formato que o /api/motorista/dados lê, até o último dia publicado', () => {
  const dia = (s) => Date.parse(s + 'T00:00:00Z') / 864e5;
  const d = { geradoEm: '2026-12-01T13:21:08', linhas: 3, foraAbastecimento: [2],
    dic: { motorista: ['José da Silva', 'MARIA SOUZA'], placa: ['ABC1D23'], combustivel: ['DIESEL S10'], fornecedor: ['POSTO X'], cidade: ['SALVADOR'] },
    col: { data: [dia('2026-11-29'), dia('2026-11-30'), dia('2026-11-30')], seg: [3600, 7200, 0], motorista: [0, 1, 0], placa: [0, 0, 0], combustivel: [0, 0, 0],
      fornecedor: [0, 0, 0], cidade: [0, 0, 0], litros: [100, 50, 0], km: [300, 200, 0], hodometro: [1000, 2000, 1000] },
    veiculos: { ABC1D23: { categoria: 'TOCO', modelo: '24.280', meta: 2.5, tanque: 300 } } };
  assert.equal(ultimoDia(d), '2026-11-30');
  const pasta = fs.mkdtempSync(path.join(os.tmpdir(), 'mot-'));
  const arq = path.join(pasta, 'a.json');
  fs.writeFileSync(arq, JSON.stringify(d));
  const r = gerar(arq, path.join(pasta, 'saida.json'));
  assert.deepEqual([r.motoristas, r.linhas], [2, 3]);
  const itens = JSON.parse(fs.readFileSync(r.arquivo, 'utf8'));
  assert.equal(itens.length, GRUPOS + 1);
  const k = chaveNome('José da Silva');
  const g = JSON.parse(itens[grupoDe(k)].value);
  assert.equal(g.geradoEm, '2026-12-01T13:21:08');
  assert.deepEqual(g.motoristas[k][1], [dia('2026-11-30'), 0, 'ABC1D23', 'DIESEL S10', 'POSTO X', 'SALVADOR', 0, 0, 1000, 0], 'linha fora de abastecimento = 0');
  assert.deepEqual(JSON.parse(itens[GRUPOS].value).veiculos.ABC1D23, { categoria: 'TOCO', modelo: '24.280', meta: 2.5 });
  fs.rmSync(pasta, { recursive: true, force: true });
  // o script publica com caminho relativo (a pasta do projeto tem espaços e acentos) e apaga a cópia com os nomes
  const s = fs.readFileSync('scripts/motoristas_do_painel.mjs', 'utf8');
  assert.match(s, /'kv', 'bulk', 'put', path\.relative\(RAIZ, r\.arquivo\)/);
  assert.match(s, /fs\.rmSync\(copia, \{ force: true \}\)/);
});
