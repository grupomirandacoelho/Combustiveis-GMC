// Manutenção preventiva (01/12/2026): regras comuns das telas "Planos de preventiva" e "Acompanhamento de preventivas"
// (e dos testes). Antes era a planilha Acompanhamento Preventiva.xlsx: uma aba por grupo de modelos, uma linha por placa e uma
// coluna por revisão (SEQ 001 aos 25 mil, SEQ 002 aos 50 mil...), com o KM atual puxado da Base.
//
// Plano = itens {id, seq, km, so_primeira} que se repetem a cada ciclo (ciclo = maior km dos itens; so_primeira = só na 1ª volta,
// como o SEQ 000 do amaciamento). Revisão guardada de uma placa = {item_id, ciclo, km_previsto, estado, ...}; cada placa pode ter o
// seu km previsto (ex.: motor refeito). As revisões depois da última guardada são calculadas aqui, mantendo o deslocamento da placa.

import { kmReal, ajustesPorPlaca, normPlaca } from './hodometro.js';

export const ESTADOS = ['prevista', 'enviada', 'realizada', 'perdida'];
export const SITUACOES = {
  vencida: { rot: 'Passou do KM', cls: 'mn-vencida', ordem: 0 },
  proxima: { rot: 'Próxima', cls: 'mn-proxima', ordem: 1 },
  enviada: { rot: 'Adicionado à programação', cls: 'mn-enviada', ordem: 2 },   // 01/12/2026: era "Enviada à oficina" (pedido do usuário)
  semkm: { rot: 'Sem KM', cls: 'mn-semkm', ordem: 3 },
  futura: { rot: 'Em dia', cls: 'mn-futura', ordem: 4 },
  realizada: { rot: 'Realizada', cls: 'mn-realizada', ordem: 5 },
  perdida: { rot: 'Perdida', cls: 'mn-perdida', ordem: 6 },
};
const MAX_VIRTUAIS = 40;

// itens do plano em ordem de km e o ciclo (maior km)
export function itensDoPlano(plano) {
  const itens = [...((plano && plano.itens) || [])].sort((a, b) => a.km - b.km);
  return { itens, ciclo: itens.length ? itens[itens.length - 1].km : 0 };
}
// km do plano para o item na volta n (sem o deslocamento da placa)
export const kmDoPlano = (item, ciclo, n) => n * ciclo + item.km;

// posições do plano em ordem: volta 0 com todos os itens; nas seguintes, sem os "só na primeira"
function* posicoes(itens, ciclo, desde = { n: 0, i: -1 }) {
  if (!itens.length || !(ciclo > 0)) return;
  let n = desde.n, i = desde.i + 1;
  for (let guarda = 0; guarda < 5000; guarda++) {
    if (i >= itens.length) { n++; i = 0; }
    const it = itens[i];
    if (!(n > 0 && it.so_primeira)) yield { n, i, item: it };
    i++;
  }
}

// revisões de uma placa: as guardadas + as seguintes pelo plano até um ciclo além do km atual (ou da última guardada).
// veiculo = {placa, km_inicio}; guardadas = linhas de manut_revisoes da placa; kmAtual = último hodômetro (ou null)
export function revisoesDaPlaca(plano, veiculo, guardadas, kmAtual) {
  const { itens, ciclo } = itensDoPlano(plano);
  const pos = new Map(itens.map((it, i) => [it.id, i]));
  const proprias = (guardadas || []).map((g) => ({ ...g, item: itens[pos.get(g.item_id)] || null, virtual: false }));
  proprias.sort((a, b) => a.km_previsto - b.km_previsto || a.id - b.id);
  const lista = [...proprias];
  if (!itens.length || !(ciclo > 0)) return lista;
  // continua depois da última guardada (pela ordem do plano), com o mesmo deslocamento dela; sem nenhuma, a partir do km_inicio
  const comItem = proprias.filter((g) => g.item);
  const ultima = comItem.reduce((m, g) => (!m || kmDoPlano(g.item, ciclo, g.ciclo) > kmDoPlano(m.item, ciclo, m.ciclo) ? g : m), null);
  const desloc = ultima ? ultima.km_previsto - kmDoPlano(ultima.item, ciclo, ultima.ciclo) : 0;
  const inicio = ultima ? { n: ultima.ciclo, i: pos.get(ultima.item_id) } : { n: 0, i: -1 };
  const kmInicio = Number(veiculo && veiculo.km_inicio) || 0;
  const base = Math.max(Number(kmAtual) || 0, ultima ? ultima.km_previsto : kmInicio);
  const alvo = base + ciclo;
  let virtuais = 0;
  for (const p of posicoes(itens, ciclo, inicio)) {
    const km = kmDoPlano(p.item, ciclo, p.n) + desloc;
    if (!ultima && km < kmInicio) continue;
    lista.push({ id: null, placa: veiculo && veiculo.placa, item_id: p.item.id, item: p.item, ciclo: p.n, km_previsto: km, estado: 'prevista',
      km_realizado: null, data_realizada: null, observacao: null, virtual: true });
    virtuais++;
    if (km > alvo || virtuais >= MAX_VIRTUAIS) break;
  }
  return lista;
}

// situação de uma revisão com o km atual da placa e o aviso do plano
export function situacao(r, kmAtual, aviso) {
  if (r.estado === 'realizada') return 'realizada';
  if (r.estado === 'perdida') return 'perdida';
  if (r.estado === 'enviada') return 'enviada';
  if (kmAtual === null || kmAtual === undefined || !Number.isFinite(Number(kmAtual))) return 'semkm';
  if (kmAtual >= r.km_previsto) return 'vencida';
  if (kmAtual >= r.km_previsto - (Number(aviso) || 0)) return 'proxima';
  return 'futura';
}
export const aberta = (r) => r.estado !== 'realizada' && r.estado !== 'perdida';
// realizada depois do km previsto (na planilha: km em vermelho)
export const feitaDepois = (r) => r.estado === 'realizada' && Number.isFinite(r.km_realizado) && r.km_realizado > r.km_previsto;

// resumo da placa para o acompanhamento: a revisão em aberto mais antiga, quantas já passaram do km e a situação
export function resumoDaPlaca(plano, veiculo, guardadas, kmAtual) {
  const lista = revisoesDaPlaca(plano, veiculo, guardadas, kmAtual);
  const abertas = lista.filter(aberta);
  const proxima = abertas[0] || null;
  const aviso = plano ? plano.aviso_km : 0;
  const temKm = kmAtual !== null && kmAtual !== undefined && Number.isFinite(Number(kmAtual));
  const sit = proxima ? situacao(proxima, kmAtual, aviso) : 'futura';
  const vencidas = abertas.filter((r) => situacao(r, kmAtual, aviso) === 'vencida').length;
  const ultimaFeita = [...lista].reverse().find((r) => r.estado === 'realizada') || null;
  return { lista, proxima, situacao: sit, vencidas, ultimaFeita, faltam: proxima && temKm ? proxima.km_previsto - kmAtual : null };
}

// "SEQ 001" + 25000 -> "SEQ 001 · 25 mil km"
export function rotuloItem(item, km) {
  const mil = (v) => (v % 1000 === 0 ? (v / 1000).toLocaleString('pt-BR') + ' mil' : v.toLocaleString('pt-BR')) + ' km';
  return (item ? item.seq + ' · ' : '') + mil(km);
}

// último hodômetro de cada placa a partir das linhas dos abastecimentos ({placa, dia, seg, hodometro}): a leitura mais recente.
// km = km real (hodômetro + ajustes do Controle de Hodômetro, ex.: virada de 1 milhão; lib/hodometro.js); hodometro = o do painel
export function kmAtualPorPlaca(linhas, ajustes) {
  const m = new Map();
  for (const l of linhas || []) {
    if (!(l.hodometro > 0)) continue;
    const p = normPlaca(l.placa);
    const t = l.dia * 86400 + (l.seg || 0), a = m.get(p);
    if (!a || t > a.t || (t === a.t && l.hodometro > a.hodometro)) m.set(p, { km: l.hodometro, hodometro: l.hodometro, dia: l.dia, t });
  }
  const aj = ajustesPorPlaca(ajustes);
  for (const [p, v] of m) if (aj.has(p)) v.km = kmReal(v.hodometro, v.dia, aj.get(p));
  return m;
}
