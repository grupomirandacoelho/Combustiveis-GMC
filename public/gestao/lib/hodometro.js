// KM real de cada placa (01/12/2026; usuário: "Alguns carros como o HFD9565 já viraram o hodômetro (mais de 1 milhão de KM), faça com que
// isso seja ligado ao KM do carro"). Ajustes da tabela km_viradas (migração 0042): {placa, dia, km, motivo}; km = 1.000.000 é a virada do
// hodômetro, outro valor é um ajuste (diferença entre o km real e o painel, ex.: painel trocado). Usado na Consulta de KM, no Controle de
// Hodômetro e na manutenção preventiva.
export const MILHAO = 1000000;
const kmDe = (a) => (a.km === null || a.km === undefined ? MILHAO : Number(a.km));
export const ehVirada = (a) => kmDe(a) === MILHAO;
// o ajuste vale para a leitura? Depois do dia sempre; no próprio dia, a virada só para as leituras já baixas (as de antes ainda
// são do fim do primeiro milhão) e o ajuste para todas
export const vale = (a, dia, hodometro) => dia > a.dia || (dia === a.dia && (!ehVirada(a) || hodometro < 500000));
// km real de uma leitura (hodômetro + ajustes que valem até ela)
export function kmReal(hodometro, dia, ajustes) {
  let km = Number(hodometro);
  for (const a of ajustes || []) if (vale(a, dia, Number(hodometro))) km += kmDe(a);
  return km;
}
// ajustes agrupados por placa (sem traço, maiúsculas)
export const normPlaca = (v) => String(v ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
export function ajustesPorPlaca(ajustes) {
  const m = new Map();
  for (const a of ajustes || []) {
    const p = normPlaca(a.placa);
    if (!m.has(p)) m.set(p, []);
    m.get(p).push({ ...a, km: kmDe(a) });
  }
  for (const l of m.values()) l.sort((x, y) => x.dia - y.dia);
  return m;
}
// queda que parece virada: a leitura anterior passava de 900 mil e a nova é menor que 200 mil
export const pareceVirada = (antes, depois) => antes >= 900000 && depois < 200000;
// queda entre as leituras i-1 e i (lista {hodometro} em ordem de data) que parece virada: além da queda, a leitura de antes da alta também
// tem de estar alta. Um pico isolado no meio de leituras baixas é digitação errada, não virada (01/12/2026: TCJ2F69 76.565 -> 902.985 ->
// 78.229; SIE2E17 92.746 -> 930.000 -> 93.168; SIE2E14 93.688 -> 999.999 -> 90.370)
export const quedaDeVirada = (ls, i) => i > 0 && pareceVirada(ls[i - 1].hodometro, ls[i].hodometro) && (i < 2 || ls[i - 2].hodometro >= 900000);
// "virou 1 milhão" / "+350.000 km" / "−12.000 km"
export function textoAjuste(a) {
  if (ehVirada(a)) return 'virou 1 milhão';
  const k = kmDe(a);
  return (k > 0 ? '+' : '−') + Math.abs(k).toLocaleString('pt-BR') + ' km';
}
