import { tokenSyncValido, json } from '../../../../lib/auth.js';
import { fonteBanco, abastecimentosDoBanco, usaBanco, geradoDoBanco } from '../../../../lib/dados-painel.js';

// Notificações no celular (26/11/2026): os arquivos de dados que a nuvem usa para avaliar as regras, os mesmos que o navegador lê em
// /gestao/dados/<nome>.json (do banco quando a chave do KV está em "banco"; senão os do vigia). Só com o token de sincronização.
// GET ?nome=abastecimentos | base-copia | consolidacao | tempo-real -> o JSON como está (sem transformar; o de abastecimentos tem ~5 MB;
//   base-copia e consolidacao podem vir como {base, delta}: quem lê junta com public/gestao/lib/listas.js juntarDiferenca)
const TIPO = { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' };
export async function onRequestGet({ request, env }) {
  if (!tokenSyncValido(request, env)) return json({ erro: 'Não autorizado.' }, 401);
  const nome = new URL(request.url).searchParams.get('nome');
  if (!['abastecimentos', 'base-copia', 'consolidacao', 'tempo-real'].includes(nome)) return json({ erro: 'Arquivo desconhecido.' }, 400);
  try {
    if (nome === 'abastecimentos' && await fonteBanco(env)) {
      const b = await abastecimentosDoBanco(env);
      if (b) return new Response(b.corpo, { headers: TIPO });
    }
    // listas do Editar abastecimentos e do Consolidador (30/11/2026: as rotinas da nuvem pegam aqui, com a cópia guardada + a diferença)
    if ((nome === 'base-copia' || nome === 'consolidacao') && await usaBanco(env, nome)) {
      const b = await geradoDoBanco(env, nome);
      if (b) return new Response(b.corpo, { headers: TIPO });
    }
  } catch (e) { console.error('push/arquivo ' + nome + ': ' + (e && e.message)); }
  const corpo = await env.DADOS.get(nome, 'stream');
  if (!corpo) return json({ erro: 'Sem dados.' }, 404);
  return new Response(corpo, { headers: TIPO });
}
