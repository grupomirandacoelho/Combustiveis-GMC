// Operacional > Controle de Hodômetro (01/12/2026; usuário: "crie uma tela nova que me permite fazer esse controle dos KM's dos carros, o
// nome pode ser "Controle de Hodômetro", coloca no grupo operacional e nele vou poder editar os KM's e "virar" esse KM após o 1 milhão").
// Ajustes na tabela km_viradas (migração 0042, a mesma da Consulta de KM): virada = +1.000.000 a partir do dia; ajuste = km a somar
// (positivo ou negativo) a partir do dia. Um ajuste por placa e dia.
// GET  -> {ajustes, preventiva: {placa: maior km das revisões da preventiva}, podeEditar}      (permissão controle-hodometro)
// POST {acao: 'virar' | 'ajustar' | 'remover', placa, dia, km?, motivo?}                       (permissão controle-hodometro-editar)
import { usuarioDaSessao, json } from '../../lib/auth.js';
import { pode } from '../../lib/permissoes.js';

const MILHAO = 1000000;
const normPlaca = (v) => String(v ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
const lista = (env) => env.DB.prepare('SELECT placa, dia, km, motivo, usuario_nome, criado_em FROM km_viradas ORDER BY placa, dia').all().then((r) => r.results);

export async function onRequestGet({ request, env }) {
  const u = await usuarioDaSessao(env.DB, request);
  if (!u) return json({ erro: 'Não conectado.' }, 401);
  if (!pode(u, 'controle-hodometro')) return json({ erro: 'Seu acesso não inclui o Controle de Hodômetro.' }, 403);
  // maior km das revisões da preventiva de cada placa: acima de 1 milhão com o hodômetro abaixo = virada ainda não marcada
  const [ajustes, prev] = await Promise.all([lista(env),
    env.DB.prepare('SELECT placa, max(coalesce(km_realizado, km_previsto)) AS km FROM manut_revisoes GROUP BY placa').all().then((r) => r.results).catch(() => [])]);
  return json({ ajustes, preventiva: Object.fromEntries(prev.map((r) => [r.placa, r.km])), podeEditar: pode(u, 'controle-hodometro-editar') });
}

export async function onRequestPost({ request, env }) {
  const origem = request.headers.get('Origin');
  if (origem && origem !== new URL(request.url).origin) return json({ erro: 'Origem não permitida.' }, 403);
  const u = await usuarioDaSessao(env.DB, request);
  if (!u) return json({ erro: 'Sua sessão terminou. Entre de novo.' }, 401);
  if (!pode(u, 'controle-hodometro-editar')) return json({ erro: 'Seu acesso ao Controle de Hodômetro é só de consulta.' }, 403);
  let d;
  try { d = await request.json(); } catch { return json({ erro: 'Dados inválidos.' }, 400); }
  const placa = normPlaca(d.placa);
  if (!/^[A-Z]{3}\d[A-Z0-9]\d{2}$/.test(placa) || !Number.isInteger(d.dia) || d.dia < 15000 || d.dia > 40000) {
    return json({ erro: 'Placa ou data inválida.' }, 400);
  }
  const motivo = d.motivo === null || d.motivo === undefined || String(d.motivo).trim() === '' ? null : String(d.motivo).trim().slice(0, 300);
  if (d.acao === 'remover') {
    await env.DB.prepare('DELETE FROM km_viradas WHERE placa = ? AND dia = ?').bind(placa, d.dia).run();
    return json({ ok: true, ajustes: await lista(env) });
  }
  let km;
  if (d.acao === 'virar') km = MILHAO;
  else if (d.acao === 'ajustar') {
    if (!Number.isInteger(d.km) || d.km === 0 || Math.abs(d.km) > 5000000) return json({ erro: 'O KM informado é igual ao do hodômetro (ou fora do normal).' }, 400);
    if (d.km === MILHAO) return json({ erro: 'Diferença de exatamente 1 milhão: use "Virar o hodômetro".' }, 400);
    km = d.km;
  } else return json({ erro: 'Ação desconhecida.' }, 400);
  const existe = await env.DB.prepare('SELECT km FROM km_viradas WHERE placa = ? AND dia = ?').bind(placa, d.dia).first();
  if (existe) return json({ erro: 'Já existe um ajuste desta placa nesse dia. Remova o de antes ou escolha outro dia.' }, 409);
  await env.DB.prepare('INSERT INTO km_viradas (placa, dia, usuario_nome, km, motivo) VALUES (?, ?, ?, ?, ?)').bind(placa, d.dia, u.nome, km, motivo).run();
  return json({ ok: true, ajustes: await lista(env) });
}
