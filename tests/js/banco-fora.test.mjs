// Banco fora do ar (30/11/2026: Supabase bloqueado por cota de tráfego): o portal entrega a última cópia boa do KV, não o arquivo
// antigo das planilhas (que parou com o vigia e mostrava só até 23/11).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { abastecimentosDoBanco, geradoDoBanco } from '../../lib/dados-painel.js';

function ambiente() {
  const kv = { 'abastecimentos-nuvem': { value: '{"publicadoAte":"2026-11-26"}', metadata: { etag: '"b1-x"' } }, 'base-copia-nuvem': { value: '{"linhas":1}', metadata: { etag: '"b2"' } } };
  return {
    SUPABASE_URL: 'https://exemplo.supabase.co', SUPABASE_KEY: 'x',
    DADOS: { get: async () => null, getWithMetadata: async (k) => kv[k] || { value: null, metadata: null } },
  };
}

test('sem resposta do banco: painéis e lista do Editar abastecimentos vêm da última cópia guardada', async () => {
  const fetchOriginal = globalThis.fetch;
  globalThis.fetch = async () => new Response('{"message":"Service for this project is restricted"}', { status: 402 });
  try {
    const env = ambiente();
    const a = await abastecimentosDoBanco(env);
    assert.equal(a && a.etag, '"b1-x"');
    const g = await geradoDoBanco(env, 'base-copia');
    assert.equal(g && g.etag, '"b2"');
    assert.equal(await geradoDoBanco(env, 'consolidacao'), null, 'sem cópia guardada: null (quem chamou segue como antes)');
  } finally { globalThis.fetch = fetchOriginal; }
});
