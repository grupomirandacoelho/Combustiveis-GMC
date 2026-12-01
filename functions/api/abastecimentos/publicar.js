// Publicar nos dashboards (26/11/2026; pedido do usuário: as transações das APIs entram com km errado e distorcem os painéis; o
// Editar abastecimentos é onde ele valida. Decisão: "Só ao publicar"): os dashboards ficam na última publicação; publicar leva todos
// os abastecimentos até ontem (D-1). Quem gera o arquivo é o agendamento do banco (gestao_dados_painel_rodar, a cada 2 min), que
// atende o pedido (migração 20261126110000_painel_publicacao.sql).
// GET  -> {ate, pedidoEm, pedidoPor, publicadoEm, publicadoPor, pendente, versao, podePublicar}  (permissão "abastecimentos")
// POST -> pede a publicação (permissão "abastecimentos-editar").
// 01/12/2026 (usuário: "O ideal seria eu alterar os abastecimentos e depois eles entram no banco de dados, quando eu clico em publicar";
// decisão "Tudo espera"): lotes e correções esperam no portal (espera = 1, migração 0040) e só vão para o banco no clique. O POST anota
// o pedido (publicacao_pedido, até os ids que existem agora), grava o que der (lib/aplicar-banco.js seguirPublicacao) e, com tudo no
// banco, pede a publicação. O que faltar a varredura de 2 em 2 min continua e publica em seguida. Banco fora do ar: erro (decisão do
// usuário "Dá erro e você me chama"), nada muda e tudo continua esperando.
// GET também devolve fila {lotes, linhas, correcoes} (o que espera a publicação) e pedido (publicação em andamento), mesmo sem banco.
import { usuarioDaSessao, json } from '../../../lib/auth.js';
import { pode } from '../../../lib/permissoes.js';
import { rpc, temBanco } from '../../../lib/supabase.js';
import { pedidoPublicacao, faltaPublicar, seguirPublicacao } from '../../../lib/aplicar-banco.js';

// o que espera a publicação (usa o índice de banco_aplicado_em: só os pendentes são lidos)
export async function filaEsperando(env) {
  const r = await env.DB.prepare(`SELECT
      (SELECT COUNT(*) FROM consolidador_lotes WHERE banco_aplicado_em IS NULL AND estado <> 'erro' AND espera = 1) AS lotes,
      (SELECT COUNT(*) FROM consolidador_lotes l, json_each(l.linhas) j WHERE l.banco_aplicado_em IS NULL AND l.estado <> 'erro' AND l.espera = 1
        AND j.type <> 'null') AS linhas,   -- excluída no Editar abastecimentos = null
      (SELECT COUNT(*) FROM alteracoes_base_copia WHERE banco_aplicado_em IS NULL AND estado <> 'erro' AND espera = 1) AS correcoes`).first();
  return { lotes: (r && r.lotes) || 0, linhas: (r && r.linhas) || 0, correcoes: (r && r.correcoes) || 0 };
}
async function pedidoInfo(env) {
  const p = await pedidoPublicacao(env);
  return p ? { em: p.pedido_em, por: p.por, falta: await faltaPublicar(env, p) } : null;
}

export async function onRequestGet({ request, env }) {
  const u = await usuarioDaSessao(env.DB, request);
  if (!u) return json({ erro: 'Não conectado.' }, 401);
  if (!pode(u, 'abastecimentos')) return json({ erro: 'Seu acesso não inclui o Editar abastecimentos.' }, 403);
  const [fila, pedido] = await Promise.all([filaEsperando(env), pedidoInfo(env)]);
  const info = temBanco(env) ? await rpc(env, 'gestao_painel_publicacao_info', {}, { ms: 8000 }).catch(() => null) : null;
  return json({ ...(info || {}), bancoFora: !info, fila, pedido, podePublicar: pode(u, 'abastecimentos-editar') });
}

export async function onRequestPost({ request, env }) {
  const origem = request.headers.get('Origin');
  if (origem && origem !== new URL(request.url).origin) return json({ erro: 'Origem não permitida.' }, 403);
  const u = await usuarioDaSessao(env.DB, request);
  if (!u) return json({ erro: 'Sua sessão terminou. Entre de novo.' }, 401);
  if (!pode(u, 'abastecimentos-editar')) return json({ erro: 'Seu acesso não permite publicar nos dashboards.' }, 403);
  if (!temBanco(env)) return json({ erro: 'O banco de dados não está configurado no portal.' }, 503);
  // banco fora do ar: não anota nada (decisão do usuário: dá erro e ele chama quem publica à mão)
  const info = await rpc(env, 'gestao_painel_publicacao_info', {}, { ms: 8000 }).catch(() => null);
  if (!info) {
    return json({ erro: 'O banco de dados está fora do ar e não foi possível publicar. Os abastecimentos e correções continuam guardados, ' +
      'esperando a publicação. Tente de novo mais tarde.' }, 502);
  }
  const ult = await env.DB.prepare(`SELECT (SELECT coalesce(MAX(id), 0) FROM consolidador_lotes) AS lote,
    (SELECT coalesce(MAX(id), 0) FROM alteracoes_base_copia) AS alteracao`).first();
  await env.DB.prepare(`INSERT INTO publicacao_pedido (id, pedido_em, por, ate_lote, ate_alteracao) VALUES (1, strftime('%Y-%m-%dT%H:%M:%SZ', 'now'), ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET pedido_em = excluded.pedido_em, por = excluded.por, ate_lote = excluded.ate_lote, ate_alteracao = excluded.ate_alteracao`)
    .bind(String(u.nome || u.usuario).slice(0, 80), ult.lote, ult.alteracao).run();
  const r = await seguirPublicacao(env);
  if (r.publicado) return json({ ok: true, ...r.info });
  if (r.erro && !r.falta) return json({ erro: 'Tudo foi gravado no banco, mas ' + r.erro + '. A publicação sai sozinha em até 2 minutos.' }, 502);
  // ainda gravando (muitos pedidos ou banco lento): a varredura de 2 em 2 min continua e publica
  return json({ ok: true, gravando: true, falta: r.falta }, 202);
}
