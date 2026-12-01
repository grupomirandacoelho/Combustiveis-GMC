// Manutenção preventiva (01/12/2026; usuário: "vamos fazer uma tela de configuração que vamos conseguir configurar a manutenção de cada
// carro [...] Outra tela vai ser de amostragem para acompanhamento"). Dados no D1 (migração 0041) enquanto o Supabase está bloqueado
// (decisão "Portal já, banco depois"; desenho das tabelas do banco em docs/MANUTENCAO.md).
// GET  -> {planos: [{..., itens}], veiculos, revisoes, pode: {registrar, configurar}}   (permissão manutencao-preventivas ou -planos)
// POST {acao, ...}:
//   'plano'           {plano: {id?, nome, marca, modelos, aviso_km, ativo, itens: [{id?, seq, km, so_primeira, descricao, produtos}]}}
//   'excluir-plano'   {id}                       (só sem placas)
//   'veiculo'         {veiculo: {placa, plano_id, marca, modelo, unidade, km_inicio, ativo, observacao}}
//   'remover-veiculo' {placa}                    (apaga as revisões guardadas da placa)
//   'revisao'         {revisao: {placa, item_id, ciclo, km_previsto, estado, km_realizado, data_realizada, observacao}}
//   'excluir-revisao' {placa, item_id, ciclo}    (volta ao que o plano diz)
// GET também devolve ajustes (km_viradas: virada de 1 milhão e ajustes do Controle de Hodômetro) para o km real de cada placa.
// Planos, placas e km previsto: "manutencao-planos-editar". Situação, km/data da realização e observação: "manutencao-preventivas-editar"
// (a equipe de manutenção; decisão do usuário "A equipe de manutenção") ou quem configura.
import { usuarioDaSessao, json } from '../../../lib/auth.js';
import { pode } from '../../../lib/permissoes.js';
import { normalizarChave } from '../../../lib/cadastros.js';
import { lista as listaCadastro } from '../cadastros/[tipo].js';

// placa -> unidade do cadastro de placas; alterações pendentes (editar/adicionar com unidade) valem por cima, na ordem em que entraram
export function unidadesDoCadastro(itens, pendentes) {
  const m = new Map();
  for (const r of itens || []) {
    const p = normalizarChave('placas', r && r.placa);
    if (p) m.set(p, r.unidade ? String(r.unidade).trim() || null : null);
  }
  for (const a of pendentes || []) {
    let d = {};
    try { d = typeof a.dados === 'string' ? JSON.parse(a.dados) : a.dados || {}; } catch {}
    const p = normalizarChave('placas', a.chave || d.placa);
    if (p && 'unidade' in d) m.set(p, d.unidade ? String(d.unidade).trim() || null : null);
  }
  return m;
}

const PLACA = /^[A-Z]{3}\d[A-Z0-9]\d{2}$/;
const ESTADOS = ['prevista', 'enviada', 'realizada', 'perdida'];
const agora = () => new Date().toISOString().slice(0, 19) + 'Z';
const inteiro = (v, min, max) => Number.isInteger(v) && v >= min && v <= max;
const texto = (v, max, min = 0) => (v === null || v === undefined ? min === 0 : typeof v === 'string' && v.trim().length >= min && v.length <= max);
const limpo = (v) => (v === null || v === undefined || String(v).trim() === '' ? null : String(v).trim());

export async function onRequestGet({ request, env }) {
  const u = await usuarioDaSessao(env.DB, request);
  if (!u) return json({ erro: 'Não conectado.' }, 401);
  if (!pode(u, 'manutencao-preventivas', 'manutencao-planos')) return json({ erro: 'Seu acesso não inclui a manutenção.' }, 403);
  const [planos, itens, veiculos, revisoes, ajustes] = await env.DB.batch([
    env.DB.prepare('SELECT id, nome, marca, modelos, aviso_km, ativo, atualizado_em, atualizado_por FROM manut_planos ORDER BY nome'),
    env.DB.prepare('SELECT id, plano_id, seq, km, so_primeira, descricao, produtos FROM manut_plano_itens ORDER BY plano_id, km'),
    env.DB.prepare('SELECT placa, plano_id, marca, modelo, unidade, km_inicio, ativo, observacao, atualizado_em, atualizado_por FROM manut_veiculos ORDER BY placa'),
    env.DB.prepare(`SELECT id, placa, item_id, ciclo, km_previsto, estado, km_realizado, data_realizada, enviada_em, observacao, atualizado_em, atualizado_por
      FROM manut_revisoes ORDER BY placa, km_previsto`),
    env.DB.prepare('SELECT placa, dia, km FROM km_viradas'),
  ]);
  // unidade de cada placa = a do cadastro (Cadastros > Placas), com as alterações ainda não gravadas por cima (01/12/2026; usuário:
  // "siga a regra do cadastro dos veiculos para separar as unidades"). Sem cadastro disponível, fica a unidade da planilha importada.
  let cadastro = new Map();
  try {
    const [{ itens: lista }, pend] = await Promise.all([listaCadastro(env, 'placas'),
      env.DB.prepare("SELECT acao, chave, dados FROM alteracoes_cadastros WHERE tipo = 'placas' AND estado IN ('pendente', 'aguardando') ORDER BY id").all()]);
    cadastro = unidadesDoCadastro(lista, pend.results);
  } catch {}
  const porPlano = new Map();
  for (const it of itens.results) {
    let produtos = [];
    try { produtos = JSON.parse(it.produtos || '[]'); } catch {}
    if (!porPlano.has(it.plano_id)) porPlano.set(it.plano_id, []);
    porPlano.get(it.plano_id).push({ ...it, so_primeira: !!it.so_primeira, produtos });
  }
  return json({
    planos: planos.results.map((p) => ({ ...p, ativo: !!p.ativo, itens: porPlano.get(p.id) || [] })),
    veiculos: veiculos.results.map((v) => ({ ...v, ativo: !!v.ativo, unidade: cadastro.has(v.placa) ? cadastro.get(v.placa) : v.unidade,
      unidade_do_cadastro: cadastro.has(v.placa) })),
    revisoes: revisoes.results,
    ajustes: ajustes.results,
    unidades_cadastro: Object.fromEntries(cadastro),   // placa -> unidade (para a placa nova já entrar na unidade do cadastro)
    pode: { registrar: pode(u, 'manutencao-preventivas-editar', 'manutencao-planos-editar'), configurar: pode(u, 'manutencao-planos-editar') },
  });
}

const evento = (env, u, placa, revisaoId, acao, dados) => env.DB.prepare('INSERT INTO manut_eventos (por, placa, revisao_id, acao, dados) VALUES (?, ?, ?, ?, ?)')
  .bind(u.nome, placa, revisaoId, acao, JSON.stringify(dados || {}));

function validarPlano(p) {
  if (!p || typeof p !== 'object') return 'Dados do plano inválidos.';
  if (!texto(p.nome, 80, 2)) return 'Nome do plano: de 2 a 80 letras.';
  if (!texto(p.marca, 60) || !texto(p.modelos, 200)) return 'Marca ou modelos longos demais.';
  if (!inteiro(p.aviso_km, 0, 100000)) return 'Aviso: número inteiro de km (0 a 100.000).';
  if (!Array.isArray(p.itens) || !p.itens.length || p.itens.length > 60) return 'O plano precisa de 1 a 60 revisões.';
  const kms = new Set();
  for (const it of p.itens) {
    if (!it || !texto(it.seq, 20, 1)) return 'Cada revisão precisa de um nome (ex.: SEQ 001).';
    if (!inteiro(it.km, 1, 5000000)) return 'KM da revisão ' + it.seq + ': número inteiro maior que zero.';
    if (kms.has(it.km)) return 'Duas revisões no mesmo km (' + it.km.toLocaleString('pt-BR') + ').';
    kms.add(it.km);
    if (!texto(it.descricao, 200)) return 'Descrição da revisão ' + it.seq + ' longa demais.';
    if (!Array.isArray(it.produtos || []) || (it.produtos || []).length > 50) return 'Revisão ' + it.seq + ': no máximo 50 produtos.';
    for (const pr of it.produtos || []) {
      if (!pr || !texto(pr.nome, 120, 1) || !texto(pr.unidade, 20)) return 'Produto da revisão ' + it.seq + ': informe o nome (até 120 letras).';
      if (pr.quantidade !== null && pr.quantidade !== undefined && !(typeof pr.quantidade === 'number' && pr.quantidade >= 0 && pr.quantidade < 1e6)) {
        return 'Quantidade do produto ' + pr.nome + ': número maior ou igual a zero.';
      }
    }
  }
  return null;
}

async function salvarPlano(env, u, p) {
  const erro = validarPlano(p);
  if (erro) return json({ erro }, 400);
  const outro = await env.DB.prepare('SELECT id FROM manut_planos WHERE nome = ? AND id <> ?').bind(p.nome.trim(), p.id || 0).first();
  if (outro) return json({ erro: 'Já existe um plano com esse nome.' }, 409);
  let id = p.id;
  if (id) {
    const r = await env.DB.prepare(`UPDATE manut_planos SET nome = ?, marca = ?, modelos = ?, aviso_km = ?, ativo = ?, atualizado_em = ?, atualizado_por = ? WHERE id = ?`)
      .bind(p.nome.trim(), limpo(p.marca), limpo(p.modelos), p.aviso_km, p.ativo === false ? 0 : 1, agora(), u.nome, id).run();
    if (!r.meta.changes) return json({ erro: 'Plano não encontrado. Recarregue a página.' }, 404);
  } else {
    id = (await env.DB.prepare(`INSERT INTO manut_planos (nome, marca, modelos, aviso_km, ativo, atualizado_em, atualizado_por) VALUES (?, ?, ?, ?, ?, ?, ?) RETURNING id`)
      .bind(p.nome.trim(), limpo(p.marca), limpo(p.modelos), p.aviso_km, p.ativo === false ? 0 : 1, agora(), u.nome).first()).id;
  }
  const atuais = (await env.DB.prepare('SELECT id FROM manut_plano_itens WHERE plano_id = ?').bind(id).all()).results.map((r) => r.id);
  const manter = new Set(p.itens.filter((it) => it.id && atuais.includes(it.id)).map((it) => it.id));
  const sair = atuais.filter((x) => !manter.has(x));
  if (sair.length) {
    const usadas = await env.DB.prepare(`SELECT count(*) n FROM manut_revisoes WHERE item_id IN (${sair.map(() => '?').join(',')})`).bind(...sair).first();
    if (usadas.n) return json({ erro: 'Não dá para tirar uma revisão do plano que já tem ' + usadas.n + ' registro(s) nas placas. Mude o km ou o nome dela.' }, 409);
  }
  const prod = (it) => JSON.stringify((it.produtos || []).map((pr) => ({ nome: pr.nome.trim(), quantidade: pr.quantidade ?? null, unidade: limpo(pr.unidade) })));
  const ops = [
    ...sair.map((x) => env.DB.prepare('DELETE FROM manut_plano_itens WHERE id = ?').bind(x)),
    // km provisório (fora da faixa válida) antes de gravar os novos: dois itens podem trocar de km entre si (UNIQUE (plano_id, km))
    ...[...manter].map((x) => env.DB.prepare('UPDATE manut_plano_itens SET km = 1000000000 + id WHERE id = ?').bind(x)),
    ...p.itens.map((it) => (it.id && manter.has(it.id)
      ? env.DB.prepare('UPDATE manut_plano_itens SET seq = ?, km = ?, so_primeira = ?, descricao = ?, produtos = ? WHERE id = ? AND plano_id = ?')
        .bind(it.seq.trim(), it.km, it.so_primeira ? 1 : 0, limpo(it.descricao), prod(it), it.id, id)
      : env.DB.prepare('INSERT INTO manut_plano_itens (plano_id, seq, km, so_primeira, descricao, produtos) VALUES (?, ?, ?, ?, ?, ?)')
        .bind(id, it.seq.trim(), it.km, it.so_primeira ? 1 : 0, limpo(it.descricao), prod(it)))),
    evento(env, u, null, null, 'plano', { id, nome: p.nome.trim(), itens: p.itens.length }),
  ];
  await env.DB.batch(ops);
  return json({ ok: true, id });
}

async function salvarVeiculo(env, u, v) {
  if (!v || typeof v !== 'object') return json({ erro: 'Dados da placa inválidos.' }, 400);
  const placa = String(v.placa || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (!PLACA.test(placa)) return json({ erro: 'Placa: 3 letras e 4 caracteres (ex.: TLB2I85).' }, 400);
  if (!Number.isInteger(v.plano_id)) return json({ erro: 'Escolha o plano da placa.' }, 400);
  if (!inteiro(v.km_inicio ?? 0, 0, 5000000)) return json({ erro: 'KM de início: número inteiro.' }, 400);
  if (!texto(v.unidade, 40) || !texto(v.marca, 60) || !texto(v.modelo, 60) || !texto(v.observacao, 500)) return json({ erro: 'Algum campo está longo demais.' }, 400);
  const plano = await env.DB.prepare('SELECT id FROM manut_planos WHERE id = ?').bind(v.plano_id).first();
  if (!plano) return json({ erro: 'Plano não encontrado. Recarregue a página.' }, 404);
  await env.DB.batch([
    env.DB.prepare(`INSERT INTO manut_veiculos (placa, plano_id, marca, modelo, unidade, km_inicio, ativo, observacao, atualizado_em, atualizado_por)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(placa) DO UPDATE SET plano_id = excluded.plano_id, marca = excluded.marca, modelo = excluded.modelo,
      unidade = excluded.unidade, km_inicio = excluded.km_inicio, ativo = excluded.ativo, observacao = excluded.observacao,
      atualizado_em = excluded.atualizado_em, atualizado_por = excluded.atualizado_por`)
      .bind(placa, v.plano_id, limpo(v.marca), limpo(v.modelo), limpo(v.unidade), v.km_inicio ?? 0, v.ativo === false ? 0 : 1, limpo(v.observacao), agora(), u.nome),
    evento(env, u, placa, null, 'veiculo', { plano_id: v.plano_id, ativo: v.ativo !== false, km_inicio: v.km_inicio ?? 0 }),
  ]);
  return json({ ok: true, placa });
}

async function salvarRevisao(env, u, r, configurar) {
  if (!r || typeof r !== 'object') return json({ erro: 'Dados da revisão inválidos.' }, 400);
  const placa = String(r.placa || '').toUpperCase();
  if (!ESTADOS.includes(r.estado)) return json({ erro: 'Situação inválida.' }, 400);
  if (!Number.isInteger(r.item_id) || !inteiro(r.ciclo, 0, 1000) || !inteiro(r.km_previsto, 1, 9999999)) return json({ erro: 'Revisão fora do formato. Recarregue a página.' }, 400);
  if (r.estado === 'realizada') {
    if (!inteiro(r.km_realizado, 1, 9999999)) return json({ erro: 'Informe o KM em que a revisão foi feita.' }, 400);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(r.data_realizada || '')) || r.data_realizada > new Date(Date.now() + 86400e3).toISOString().slice(0, 10)) {
      return json({ erro: 'Informe a data em que a revisão foi feita (até hoje).' }, 400);
    }
  }
  if (!texto(r.observacao, 500)) return json({ erro: 'Observação: até 500 letras.' }, 400);
  const ok = await env.DB.prepare('SELECT v.placa FROM manut_veiculos v JOIN manut_plano_itens i ON i.plano_id = v.plano_id WHERE v.placa = ? AND i.id = ?')
    .bind(placa, r.item_id).first();
  if (!ok) return json({ erro: 'Essa revisão não é do plano da placa. Recarregue a página.' }, 409);
  const antes = await env.DB.prepare('SELECT id, km_previsto, estado, enviada_em FROM manut_revisoes WHERE placa = ? AND item_id = ? AND ciclo = ?')
    .bind(placa, r.item_id, r.ciclo).first();
  // só quem configura muda o km previsto de uma revisão já guardada; a equipe registra a situação
  const kmPrevisto = antes && !configurar ? antes.km_previsto : r.km_previsto;
  const realizada = r.estado === 'realizada';
  const enviadaEm = r.estado === 'enviada' ? (antes && antes.enviada_em) || agora() : (antes && antes.enviada_em) || null;
  const salvo = await env.DB.prepare(`INSERT INTO manut_revisoes (placa, item_id, ciclo, km_previsto, estado, km_realizado, data_realizada, enviada_em, observacao, atualizado_em, atualizado_por)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(placa, item_id, ciclo) DO UPDATE SET km_previsto = excluded.km_previsto, estado = excluded.estado,
    km_realizado = excluded.km_realizado, data_realizada = excluded.data_realizada, enviada_em = excluded.enviada_em, observacao = excluded.observacao,
    atualizado_em = excluded.atualizado_em, atualizado_por = excluded.atualizado_por RETURNING id`)
    .bind(placa, r.item_id, r.ciclo, kmPrevisto, r.estado, realizada ? r.km_realizado : null, realizada ? r.data_realizada : null, enviadaEm,
      limpo(r.observacao), agora(), u.nome).first();
  const reaberta = antes && (antes.estado === 'realizada' || antes.estado === 'perdida') && r.estado === 'prevista';
  const acao = antes && antes.estado === r.estado ? 'editada' : reaberta ? 'reaberta' : r.estado;
  await evento(env, u, placa, salvo.id, acao, { item_id: r.item_id, ciclo: r.ciclo, km_previsto: kmPrevisto, km_realizado: realizada ? r.km_realizado : null,
    data: realizada ? r.data_realizada : null, observacao: limpo(r.observacao), antes: antes ? antes.estado : null }).run();
  return json({ ok: true, id: salvo.id });
}

export async function onRequestPost({ request, env }) {
  const origem = request.headers.get('Origin');
  if (origem && origem !== new URL(request.url).origin) return json({ erro: 'Origem não permitida.' }, 403);
  const u = await usuarioDaSessao(env.DB, request);
  if (!u) return json({ erro: 'Sua sessão terminou. Entre de novo.' }, 401);
  let d;
  try { d = await request.json(); } catch { return json({ erro: 'Dados inválidos.' }, 400); }
  const configurar = pode(u, 'manutencao-planos-editar');
  const registrar = configurar || pode(u, 'manutencao-preventivas-editar');
  if (d.acao === 'revisao') {
    if (!registrar) return json({ erro: 'Seu acesso às preventivas é só de consulta.' }, 403);
    return salvarRevisao(env, u, d.revisao, configurar);
  }
  if (!configurar) return json({ erro: 'Seu acesso aos planos de preventiva é só de consulta.' }, 403);
  if (d.acao === 'plano') return salvarPlano(env, u, d.plano);
  if (d.acao === 'veiculo') return salvarVeiculo(env, u, d.veiculo);
  if (d.acao === 'excluir-plano') {
    const n = await env.DB.prepare('SELECT count(*) n FROM manut_veiculos WHERE plano_id = ?').bind(d.id).first();
    if (n.n) return json({ erro: 'O plano tem ' + n.n + ' placa(s). Passe as placas para outro plano antes de excluir.' }, 409);
    await env.DB.batch([env.DB.prepare('DELETE FROM manut_planos WHERE id = ?').bind(d.id), evento(env, u, null, null, 'plano-excluido', { id: d.id })]);
    return json({ ok: true });
  }
  if (d.acao === 'remover-veiculo') {
    const placa = String(d.placa || '').toUpperCase();
    await env.DB.batch([env.DB.prepare('DELETE FROM manut_veiculos WHERE placa = ?').bind(placa), evento(env, u, placa, null, 'veiculo-removido', {})]);
    return json({ ok: true });
  }
  if (d.acao === 'excluir-revisao') {
    const placa = String(d.placa || '').toUpperCase();
    const r = await env.DB.prepare('DELETE FROM manut_revisoes WHERE placa = ? AND item_id = ? AND ciclo = ? RETURNING id').bind(placa, d.item_id, d.ciclo).first();
    if (r) await evento(env, u, placa, r.id, 'excluida', { item_id: d.item_id, ciclo: d.ciclo }).run();
    return json({ ok: true });
  }
  return json({ erro: 'Ação desconhecida.' }, 400);
}
