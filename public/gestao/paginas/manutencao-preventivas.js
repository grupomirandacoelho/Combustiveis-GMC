// Manutenção > Acompanhamento de preventivas (01/12/2026; usuário: "ao invés de colocar na planilha para a equipe de manutenção, eles vão
// acompanhar pelo site, ou seja quando chegar a um KM X para aquele KM indicado ele vai indicar para eles"). Uma linha por placa no
// controle: a revisão em aberto mais antiga, o KM atual (último hodômetro dos abastecimentos) e quanto falta. Situação:
//  - Passou do KM: o km atual já passou do previsto;
//  - Próxima: falta menos que o aviso do plano (padrão 5.000 km; 8.160 e MB 1634: 1.500 km);
//  - Enviada à oficina (a laranja da planilha), Em dia, Sem KM (placa sem abastecimento com hodômetro).
// A equipe registra (permissão manutencao-preventivas-editar): enviada à oficina, realizada (km e data), perdida, observação.
// Ajustes de 01/12/2026 (usuário): busca de placa; lápis "Editar situação" no fim da linha; coluna Modelo com a marca/modelo da própria
// placa (do cadastro do sistema, placas.xlsx) em vez do plano (que junta vários modelos); km real com a virada do hodômetro.
// 01/12/2026 (usuário: "Não quero rolagem lateral, ajuste para caber tudo na tela" e "Em vez de ter uma grande rolagem para baixo faça
// igual é em Editar abastecimentos"): tabela de largura fixa (textos longos cortados), "Última feita" só na janela da placa, colunas
// menos importantes somem na tela estreita e a tabela tem rolagem própria com o cabeçalho preso (gestao.css .mn-rolagem).
import { carregarDados, fmt, esc, fmtDia } from '../lib/dados.js';
import { criarFiltros } from '../lib/filtros.js';
import { tabelaOrdenavel } from '../lib/tabela.js';
import { SITUACOES, resumoDaPlaca, kmAtualPorPlaca, rotuloItem } from '../lib/manutencao.js';
import { buscarManutencao, abrirRegistro, abrirRevisoesPlaca, seloSituacao } from '../lib/manutencao-ui.js';

const VAZIO = '(vazio)';
// indicadores no topo; clicar filtra a situação ("Em dia" conta também as placas sem KM)
const CARTOES = [
  { sit: 'vencida', rot: 'Passaram do KM' },
  { sit: 'proxima', rot: 'Próximas' },
  { sit: 'enviada', rot: 'Adicionados à programação' },
  { sit: 'futura', rot: 'Em dia' },
];

export async function montar(ctx) {
  const { pagina } = ctx;
  pagina.innerHTML = '<div class="carregando"><div class="giro"></div>Carregando as preventivas…</div>';
  let info, dados;
  try {
    [info, dados] = await Promise.all([buscarManutencao(), carregarDados({ tempoReal: true }).catch(() => null)]);
  } catch (e) {
    if (e.message !== 'sessão') pagina.innerHTML = '<div class="vazio">' + esc(e.message) + ' Recarregue a página para tentar de novo.</div>';
    return {};
  }
  const kms = kmAtualPorPlaca(dados ? dados.linhas : [], info.ajustes);   // km real (com a virada de 1 milhão)
  let linhas = [];
  function montarLinhas() {
    const planos = new Map(info.planos.map((p) => [p.id, p]));
    const porPlaca = new Map();
    for (const r of info.revisoes) { if (!porPlaca.has(r.placa)) porPlaca.set(r.placa, []); porPlaca.get(r.placa).push(r); }
    linhas = info.veiculos.filter((v) => v.ativo).map((v) => {
      const plano = planos.get(v.plano_id) || null, k = kms.get(v.placa) || null;
      const res = resumoDaPlaca(plano, v, porPlaca.get(v.placa) || [], k ? k.km : null);
      return { v, plano, km: k ? k.km : null, painel: k ? k.hodometro : null, diaKm: k ? k.dia : null, ...res };
    });
  }
  montarLinhas();
  const ultimaLeitura = [...kms.values()].reduce((m, k) => Math.max(m, k.dia), -Infinity);

  pagina.innerHTML = `
    <section class="filtros" id="mp-filtros" aria-label="Filtros"></section>
    <div class="chips" id="mp-chips" aria-live="polite"></div>
    <div class="bomba-registros mn-kpis" id="mp-kpis"></div>
    <section class="painel painel-tabela">
      <div class="painel-cab"><h2>Placas no controle de preventivas</h2><span class="conta" id="mp-conta"></span></div>
      <div class="tabela-ferramentas mn-ferramentas">
        <label class="campo-form"><span>Pesquisar placa</span><input id="mp-busca" type="search" autocomplete="off" maxlength="8" placeholder="Ex.: HFD9565"></label>
      </div>
      <p class="nota">Clique numa placa para ver todas as revisões dela. O KM atual é o último hodômetro dos abastecimentos${Number.isFinite(ultimaLeitura) ? ' (leituras até ' + esc(fmtDia(ultimaLeitura)) + ')' : ''}.</p>
      <div class="tabela-rolagem mn-rolagem"><table class="dados mn-tabela" id="mp-tabela"></table></div>
    </section>`;
  const el = (id) => pagina.querySelector('#' + id);
  const v = (x) => (x === null || x === undefined || x === '' ? VAZIO : String(x));
  const filtros = criarFiltros({
    dimensoes: [
      { id: 'placa', rotulo: 'Placa', valor: (l) => l.v.placa },
      { id: 'unidade', rotulo: 'Unidade', valor: (l) => v(l.v.unidade) },
      { id: 'plano', rotulo: 'Plano', valor: (l) => v(l.plano && l.plano.nome) },
      { id: 'situacao', rotulo: 'Situação', valor: (l) => SITUACOES[l.situacao].rot },
    ],
    filtrosEl: el('mp-filtros'), chipsEl: el('mp-chips'), rota: '#/manutencao-preventivas', prefixo: 'mp',
    obterBase: () => linhas, obterLimites: () => [0, 0], aoMudar: () => desenhar(),
  });
  const registrar = info.pode.registrar, configurar = info.pode.configurar;
  const faltamTxt = (l) => (l.faltam === null ? '<span class="sem-dado">—</span>' : l.faltam >= 0 ? fmt.int(l.faltam) + ' km'
    : '<span class="mn-passou">passou ' + fmt.int(-l.faltam) + ' km</span>');
  const tabela = tabelaOrdenavel(el('mp-tabela'), {
    colunas: [
      { id: 'placa', rot: 'Placa', v: (l) => l.v.placa, html: (l) => '<strong data-placa="' + esc(l.v.placa) + '">' + esc(l.v.placa) + '</strong><small class="cidade-linha">' + esc(l.v.unidade || '—') + '</small>' },
      // modelo da própria placa (o plano junta vários modelos e fica embaixo)
      { id: 'modelo', rot: 'Modelo', v: (l) => [l.v.marca, l.v.modelo].filter(Boolean).join(' '),
        html: (l) => esc([l.v.marca, l.v.modelo].filter(Boolean).join(' ') || '—') + '<small class="cidade-linha">plano ' + esc(l.plano ? l.plano.nome : '—') + '</small>' },
      // km real (com a virada de 1 milhão do Controle de Hodômetro); o do painel embaixo quando é diferente
      { id: 'km', rot: 'KM atual', n: true, v: (l) => l.km, html: (l) => (l.km === null ? '<span class="sem-dado">—</span>' : fmt.int(l.km) +
        (l.diaKm !== null ? '<small class="cidade-linha">' + esc(fmtDia(l.diaKm)) + (l.painel !== l.km ? ' · painel ' + fmt.int(l.painel) : '') + '</small>' : '')) },
      { id: 'proxima', rot: 'Próxima revisão', n: true, v: (l) => (l.proxima ? l.proxima.km_previsto : null),
        // embaixo: quanto falta (na tela estreita a coluna Faltam some) e quantas já passaram do km
        html: (l) => (l.proxima ? esc(rotuloItem(l.proxima.item, l.proxima.km_previsto)) + '<small class="cidade-linha mn-so-estreita">' + faltamTxt(l) + '</small>' +
          (l.vencidas > 1 ? '<small class="cidade-linha mn-passou">' + l.vencidas + ' revisões passaram do KM</small>' : '') : '—') },
      { id: 'faltam', rot: 'Faltam', n: true, v: (l) => l.faltam, html: faltamTxt },
      // situação primeiro, depois o que falta menos (ordem de urgência)
      { id: 'sit', rot: 'Situação', v: (l) => SITUACOES[l.situacao].ordem * 1e8 + (l.faltam === null ? 5e7 : Math.max(-4e7, Math.min(4e7, l.faltam))), html: (l) => seloSituacao(l.situacao) },
      { id: 'obs', rot: 'Observação', v: (l) => (l.proxima && l.proxima.observacao) || l.v.observacao || '',
        html: (l) => { const o = (l.proxima && l.proxima.observacao) || l.v.observacao; return o ? '<span class="mn-obs" title="' + esc(o) + '">' + esc(o) + '</span>' : '<span class="sem-dado">—</span>'; } },
      ...(registrar ? [{ id: 'acao', rot: 'Editar', v: null, html: (l) => (l.proxima ? '<button type="button" class="btn-lixeira btn-editar" data-registrar="' + esc(l.v.placa) +
        '" aria-label="Editar a situação da revisão de ' + esc(l.v.placa) + '" title="Editar a situação"><svg aria-hidden="true"><use href="#i-lapis"/></svg></button>' : '') }] : []),
    ],
    padrao: { campo: 'sit', dir: 1 },
    vazio: 'Nenhuma placa com esses filtros.',
    classeLinha: (l) => 'linha-clicavel mn-linha-' + l.situacao,
  });

  function desenharKpis(base) {
    const conta = (s) => base.filter((l) => l.situacao === s || (s === 'futura' && l.situacao === 'semkm')).length;
    const ativo = filtros.sel.situacao;
    el('mp-kpis').innerHTML = CARTOES.map((c) => {
      const on = ativo.has(SITUACOES[c.sit].rot), n = conta(c.sit);
      return '<button type="button" class="registro mn-kpi mn-kpi-' + c.sit + (on ? ' ativo' : '') + '" data-sit="' + c.sit + '" aria-pressed="' + on + '">' +
        '<span class="reg-rot">' + esc(c.rot) + '</span><span class="reg-val"><span class="reg-num num">' + fmt.int(n) + '</span><span class="reg-uni">' + (n === 1 ? 'placa' : 'placas') + '</span></span></button>';
    }).join('');
  }
  function desenhar() {
    filtros.atualizarUI();
    desenharKpis(linhas.filter((l) => filtros.passa(l, 'situacao')));
    const busca = el('mp-busca').value.toUpperCase().replace(/[^A-Z0-9]/g, '');
    const ls = linhas.filter((l) => filtros.passa(l) && (!busca || l.v.placa.includes(busca)));
    el('mp-conta').textContent = fmt.int(ls.length) + (ls.length === 1 ? ' placa' : ' placas');
    tabela.atualizar(ls);
  }
  ctx.definirSub(fmt.int(linhas.length) + ' placas em ' + info.planos.length + ' planos de preventiva. Planos e placas ficam em "Planos de preventiva".');

  async function recarregar() {
    try { info = await buscarManutencao(); montarLinhas(); desenhar(); } catch (e) { if (e.message !== 'sessão') ctx.aviso(e.message); }
  }
  const obterPlaca = (placa) => () => {
    const l = linhas.find((x) => x.v.placa === placa) || {};
    const vv = info.veiculos.find((x) => x.placa === placa);
    return { veiculo: vv, plano: info.planos.find((p) => p.id === vv.plano_id) || null, guardadas: info.revisoes.filter((r) => r.placa === placa),
      kmAtual: l.km ?? null, diaKm: l.diaKm ?? null };
  };
  el('mp-busca').addEventListener('input', () => desenhar());
  el('mp-kpis').addEventListener('click', (e) => {
    const b = e.target.closest('[data-sit]');
    if (b) filtros.alternar('situacao', SITUACOES[b.dataset.sit].rot);
  });
  el('mp-tabela').addEventListener('click', async (e) => {
    const reg = e.target.closest('[data-registrar]');
    if (reg) {
      const l = linhas.find((x) => x.v.placa === reg.dataset.registrar);
      if (await abrirRegistro({ veiculo: l.v, plano: l.plano, kmAtual: l.km, revisao: l.proxima, lista: l.lista, configurar,
        estadoSugerido: l.situacao === 'enviada' ? 'realizada' : 'enviada' })) { await recarregar(); ctx.aviso('Revisão de ' + l.v.placa + ' gravada.'); }
      return;
    }
    if (e.target.closest('button, a, input, select')) return;
    const marca = e.target.closest('tbody tr') && e.target.closest('tbody tr').querySelector('[data-placa]');
    if (marca) abrirRevisoesPlaca({ obter: obterPlaca(marca.dataset.placa), registrar, configurar, aoMudar: recarregar, aviso: ctx.aviso });
  });

  desenhar();
  return { desmontar() { filtros.destruir(); } };
}
