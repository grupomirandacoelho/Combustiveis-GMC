import { usuarioDaSessao, json } from '../../../lib/auth.js';
import { fonteBanco, versaoDoBanco } from '../../../lib/dados-painel.js';

// versão do arquivo dos painéis = o ETag que o navegador recebeu, sem aspas (public/gestao/lib/dados.js lê o ETag)
export const versaoDoEtag = (etag) => String(etag || '').replace(/^W\//, '').replace(/"/g, '');

// Versão dos dados dos dashboards: o site consulta de tempos em tempos para saber se há carga nova.
export async function onRequestGet({ request, env }) {
  const u = await usuarioDaSessao(env.DB, request);
  if (!u) return json({ erro: 'Não conectado.' }, 401);
  const [info, status, plantao, tempoReal] = await Promise.all([env.DADOS.get('versao', 'json'), env.DADOS.get('status', 'json'),
    // qual computador está sincronizando agora (revezamento principal/reserva); sem a tabela ainda, fica nulo
    env.DB.prepare('SELECT p.maquina, p.desde, p.renovado, v.prioridade FROM plantao p LEFT JOIN vigias v ON v.maquina = p.maquina WHERE p.id = 1').first().catch(() => null),
    env.DADOS.get('tempo-real-versao', 'json')]);   // transações das APIs dos cartões ainda fora da Base
  // status: andamento do sincronizador (processando / ok / erro), para o botão Atualizar explicar o que está acontecendo
  // a versão do site junta a da Base e a das transações em tempo real (lib/dados.js monta a mesma combinação)
  const mais = tempoReal && tempoReal.versao ? '+' + tempoReal.versao : '';
  // vigia desligado (15.4, 27/11/2026): o plantão fica vazio e a linha "Sincronização: computador ..." sai do Início
  const resto = { tempoReal: tempoReal || null, plantao: plantao && plantao.maquina ? plantao : null };
  // painéis lendo do banco (desde 19/11/2026): a versão é a do banco, não a da última carga do vigia. Antes desta correção (25/11) as
  // duas nunca batiam e o botão "Atualizar: dados novos" ficava aceso o tempo todo. O andamento do vigia (status) não vale aqui.
  if (await fonteBanco(env).catch(() => false)) {
    const b = await versaoDoBanco(env).catch(() => null);
    if (b) {
      // publicado (26/11/2026): o tempo real das APIs não entra nos painéis, então não conta para o aviso de dados novos
      const pub = b.v.publicadoAte || null;
      return json({ versao: versaoDoEtag(b.etag) + (pub ? '' : mais), geradoEm: b.v.geradoEm || null, linhas: b.v.linhas ?? null, origem: 'banco',
        publicadoAte: pub, status: null, ...resto, ...(pub ? { tempoReal: null } : {}) });
    }
    // banco fora do ar (30/11/2026): o portal entrega a última cópia guardada (lib/dados-painel.js); a versão é a dela, para o aviso
    // "Atualizar: dados novos" não ficar aceso à toa
    const g = await env.DADOS.getWithMetadata('abastecimentos-nuvem', 'stream').catch(() => null);
    if (g && g.value && g.value.cancel) g.value.cancel();
    if (g && g.metadata && g.metadata.etag) {
      return json({ versao: versaoDoEtag(g.metadata.etag), geradoEm: null, linhas: null, origem: 'banco (cópia guardada)', status: null, ...resto, tempoReal: null });
    }
  }
  const versao = info && info.versao ? info.versao + mais : null;
  return json({ ...(info || {}), versao, status: status || null, ...resto });
}
