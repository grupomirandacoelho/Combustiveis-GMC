// 01/12/2026 (pedido do usuário "Pode fazer a mudança"): estado das rotinas da nuvem no portal (D1, /api/sync/nuvem-cache) em vez de
// public.nuvem_cache no Supabase, lido inteiro a cada rodada (~1,3 GB/dia de tráfego de saída). Roda a rota num SQLite de verdade com
// todas as migrações do D1 e lê/grava pelo mesmo código das Edge Functions (lib/nuvem/cache-portal.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { onRequestGet, onRequestPost, PARTE } from '../../functions/api/sync/nuvem-cache.js';
import { cachePortal, lerCachePortal } from '../../lib/nuvem/cache-portal.js';

const PASTA = new URL('../../migrations/', import.meta.url);
const ler = (p) => fs.readFileSync(new URL('../../' + p, import.meta.url), 'utf8');
function d1() {
  const db = new DatabaseSync(':memory:');
  for (const f of fs.readdirSync(PASTA).filter((n) => n.endsWith('.sql')).sort()) db.exec(fs.readFileSync(new URL(f, PASTA), 'utf8'));
  const leituras = [];
  const prep = (sql) => {
    let args = [];
    const st = {
      sql, get args() { return args; },
      bind(...a) { args = a; return st; },
      async run() { db.prepare(sql).run(...args); return { meta: {} }; },
      async all() { const r = db.prepare(sql).all(...args); leituras.push(r.length); return { results: r }; },
    };
    return st;
  };
  const batch = async (sts) => { db.exec('BEGIN'); try { for (const s of sts) db.prepare(s.sql).run(...s.args); db.exec('COMMIT'); } catch (e) { db.exec('ROLLBACK'); throw e; } };
  return { db, leituras, DB: { prepare: prep, batch } };
}
const TOKEN = 'tok';
function portalDe(DB) {
  const env = { DB, SYNC_TOKEN: TOKEN };
  return async (metodo, rota, corpo) => {
    const request = new Request('https://portal.test' + rota, { method: metodo, headers: { Authorization: 'Bearer ' + TOKEN },
      body: corpo === undefined ? undefined : JSON.stringify(corpo) });
    const r = await (metodo === 'GET' ? onRequestGet : onRequestPost)({ request, env });
    const t = await r.text();
    if (!r.ok) throw new Error(metodo + ' ' + rota + ': ' + r.status + ' ' + t);
    return JSON.parse(t);
  };
}

test('grava e lê o estado de uma rotina: valor grande em partes, páginas de ~1 MB e só o prefixo pedido', async () => {
  const { db, DB, leituras } = d1();
  const portal = portalDe(DB);
  const c = await cachePortal(portal, 'cartoes-api:');
  const grande = { em: 1, ticket: Array.from({ length: 9000 }, (_, i) => ({ id: i, nome: 'MOTORISTA ' + i, cidade: 'SÃO PAULO' })), truckpag: [] };
  for (let d = 1; d <= 30; d++) await c.gravar('dia:2026-11-' + String(d).padStart(2, '0'), d === 15 ? grande : { em: d, ticket: [{ x: 'ç'.repeat(40000) }], truckpag: [] });
  await c.gravar('tardios', ['ticket:1']);
  await (await cachePortal(portal, 'conciliacao:')).gravar('saida', { n: 1 });
  await (await cachePortal(portal, 'conferencia:')).gravar('x', 2);
  // o valor grande foi em várias linhas; os outros numa só
  const partes = db.prepare("SELECT count(*) n FROM nuvem_cache WHERE nome = 'cartoes-api:dia:2026-11-15'").get().n;
  assert.equal(partes, Math.ceil(JSON.stringify(grande).length / PARTE));
  assert.ok(partes > 1);
  leituras.length = 0;
  const tudo = await lerCachePortal(portal, 'cartoes-api:');
  assert.equal(Object.keys(tudo).length, 31);
  assert.deepEqual(tudo['dia:2026-11-15'], grande);
  assert.equal(tudo['dia:2026-11-30'].ticket[0].x.length, 40000);
  assert.deepEqual(tudo.tardios, ['ticket:1']);
  assert.ok(leituras.length > 1, 'mais de uma página');
  assert.ok(leituras.every((n) => n <= 60));
  // outros prefixos não se misturam ('conciliacao:' e 'conferencia:' começam igual)
  assert.deepEqual(await lerCachePortal(portal, 'conciliacao:'), { saida: { n: 1 } });
  assert.deepEqual(await lerCachePortal(portal, 'conferencia:'), { x: 2 });
  // regravar troca o valor inteiro (sem sobrar parte velha)
  await c.gravar('dia:2026-11-15', { em: 2, ticket: [], truckpag: [] });
  assert.equal(db.prepare("SELECT count(*) n FROM nuvem_cache WHERE nome = 'cartoes-api:dia:2026-11-15'").get().n, 1);
  assert.deepEqual((await lerCachePortal(portal, 'cartoes-api:'))['dia:2026-11-15'], { em: 2, ticket: [], truckpag: [] });
  // a leitura feita no início continua valendo na memória da rodada
  assert.deepEqual(await c.ler('tardios', []), ['ticket:1']);
  assert.equal(await c.ler('nao-existe', 'padrao'), 'padrao');
});

test('rota: só com o token de sincronização e só os prefixos das rotinas', async () => {
  const { DB } = d1();
  const env = { DB, SYNC_TOKEN: TOKEN };
  const pedir = (metodo, rota, auth = TOKEN, body) => (metodo === 'GET' ? onRequestGet : onRequestPost)({ env,
    request: new Request('https://portal.test' + rota, { method: metodo, headers: { Authorization: 'Bearer ' + auth }, body }) });
  assert.equal((await pedir('GET', '/api/sync/nuvem-cache?prefixo=cartoes-api:', 'errado')).status, 401);
  assert.equal((await pedir('POST', '/api/sync/nuvem-cache?nome=cartoes-api:x', 'errado', '1')).status, 401);
  assert.equal((await pedir('GET', '/api/sync/nuvem-cache?prefixo=')).status, 400);
  assert.equal((await pedir('GET', '/api/sync/nuvem-cache?prefixo=geo:')).status, 400);
  assert.equal((await pedir('POST', '/api/sync/nuvem-cache?nome=outra:x', TOKEN, '1')).status, 400);
  assert.equal((await pedir('POST', '/api/sync/nuvem-cache?nome=cartoes-api:', TOKEN, '1')).status, 400);
  assert.equal((await pedir('POST', '/api/sync/nuvem-cache?nome=cartoes-api:x', TOKEN, '<html>')).status, 400);
  assert.equal((await pedir('POST', '/api/sync/nuvem-cache?nome=cartoes-api:x', TOKEN, '[1,2]')).status, 200);
  assert.equal(await (await pedir('GET', '/api/sync/nuvem-cache?prefixo=cartoes-api:')).text(), '{"itens":{"x":[1,2]},"proximo":null}');
});

test('as rotinas da nuvem guardam o estado no portal; só geo: segue no banco (pg_cron grava geo:candidatos)', () => {
  const nuvem = ler('supabase/functions/_shared/nuvem.ts');
  assert.match(nuvem, /if \(onde === 'portal'\) return cachePortal\(portal, prefixo\);/);
  assert.match(nuvem, /import \{ cachePortal \} from '\.\/cache-portal\.js';/);
  const api = ler('supabase/functions/cartoes-api/index.ts');
  assert.doesNotMatch(api, /gestao_nuvem_cache_(ler|gravar)/);
  assert.match(api, /await cacheNuvem\(P\)/);
  assert.match(ler('supabase/functions/geo-postos/index.ts'), /cacheNuvem\('geo:', 'banco'\)/);
  for (const f of ['cadastros-cartoes', 'conciliacao-nfs', 'conferencia-cartoes', 'notificacoes-push']) {
    assert.doesNotMatch(ler('supabase/functions/' + f + '/index.ts'), /gestao_nuvem_cache_(ler|gravar)|cacheNuvem\('[a-z-]+:', 'banco'\)/, f);
  }
  assert.match(ler('scripts/nuvem_publicar.mjs'), /'cache-portal\.js': 'lib\/nuvem\/cache-portal\.js'/);
});
