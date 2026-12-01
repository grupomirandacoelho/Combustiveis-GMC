// Estado das rotinas da nuvem guardado no portal (01/12/2026, pedido do usuário "Pode fazer a mudança"): antes em public.nuvem_cache
// no Supabase, lido inteiro a cada rodada (~1,3 GB/dia de tráfego de saída só nas APIs dos cartões; o plano grátis tem 5 GB/mês e o
// projeto foi bloqueado em 27/11). Agora na tabela nuvem_cache do D1, pela rota /api/sync/nuvem-cache (páginas de ~1 MB).
// portal(metodo, rota, corpo) = a chamada ao portal com o token de sincronização (supabase/functions/_shared/nuvem.ts).
// Copiado para supabase/functions/_shared pelo scripts/nuvem_publicar.mjs.

// tudo do prefixo: {<nome sem o prefixo>: valor}
export async function lerCachePortal(portal, prefixo) {
  const dados = {};
  let depois = '';
  for (let volta = 0; volta < 500; volta++) {
    const j = await portal('GET', '/api/sync/nuvem-cache?prefixo=' + encodeURIComponent(prefixo) + (depois ? '&depois=' + encodeURIComponent(depois) : ''));
    Object.assign(dados, (j && j.itens) || {});
    if (!j || !j.proximo || j.proximo === depois) break;
    depois = j.proximo;
  }
  return dados;
}

export const gravarCachePortal = (portal, nome, valor) =>
  portal('POST', '/api/sync/nuvem-cache?nome=' + encodeURIComponent(nome), valor === undefined ? null : valor);

// {ler(nome, padrao), gravar(nome, valor)}: lê tudo do prefixo uma vez; grava item a item (na memória e no portal)
export async function cachePortal(portal, prefixo) {
  const dados = await lerCachePortal(portal, prefixo);
  return {
    ler: async (nome, padrao) => (nome in dados ? dados[nome] : padrao),
    gravar: async (nome, valor) => { dados[nome] = valor; await gravarCachePortal(portal, prefixo + nome, valor); },
  };
}
