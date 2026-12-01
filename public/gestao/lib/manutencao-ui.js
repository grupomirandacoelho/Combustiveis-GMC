// Manutenção preventiva (01/12/2026): pedaços de tela comuns ao "Acompanhamento de preventivas" e aos "Planos de preventiva":
// selo da situação, janela "Registrar revisão" (equipe de manutenção: enviada à oficina, realizada com km e data, perdida, observação)
// e janela "Revisões da placa" (todas as revisões, guardadas e as próximas pelo plano). Gravação em /api/manutencao.
import { fmt, esc, fmtDia } from './dados.js';
import { tabelaOrdenavel } from './tabela.js';
import { confirmar } from './confirmar.js';
import { SITUACOES, situacao, feitaDepois, aberta, rotuloItem, revisoesDaPlaca } from './manutencao.js';

export const kmTxt = (v) => (v === null || v === undefined || !Number.isFinite(Number(v)) ? '—' : fmt.int(v) + ' km');
export const seloSituacao = (sit) => '<span class="mn-st ' + SITUACOES[sit].cls + '">' + esc(SITUACOES[sit].rot) + '</span>';
const hojeIso = () => new Date(Date.now() - 3 * 3600e3).toISOString().slice(0, 10);   // dia na Bahia
const dataBR = (iso) => (iso ? String(iso).slice(0, 10).split('-').reverse().join('/') : '');
const lerKm = (s) => { const t = String(s ?? '').replace(/\D/g, ''); return t ? Number(t) : null; };

export async function enviarManutencao(corpo) {
  const r = await fetch('/api/manutencao', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(corpo) });
  if (r.status === 401) { location.href = '/?entrar=1'; throw new Error('sessão'); }
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.erro || 'Não foi possível gravar (' + r.status + ').');
  return j;
}
export async function buscarManutencao() {
  const r = await fetch('/api/manutencao', { credentials: 'same-origin', cache: 'no-store' });
  if (r.status === 401) { location.href = '/?entrar=1'; throw new Error('sessão'); }
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.erro || 'Não foi possível carregar a manutenção (' + r.status + ').');
  return j;
}

function novaJanela(classe, html) {
  const dlg = document.createElement('dialog');
  dlg.className = 'dialogo ' + (classe || '');
  dlg.innerHTML = html;
  document.body.appendChild(dlg);
  dlg.addEventListener('close', () => dlg.remove());
  dlg.showModal();
  return dlg;
}

// Registrar revisão. o = {veiculo, plano, kmAtual, revisao (a escolhida), lista (revisões da placa), configurar, estadoSugerido}
// -> Promise<boolean> (true = gravou)
export function abrirRegistro(o) {
  const { veiculo, plano, kmAtual, configurar } = o;
  const opcoes = o.lista.filter((r) => aberta(r) || r === o.revisao);
  const chave = (r) => r.item_id + ':' + r.ciclo;
  const atual = o.revisao || opcoes[0];
  return new Promise((resolver) => {
    let gravou = false;
    const dlg = novaJanela('mn-registro', `
      <h2>Registrar revisão · ${esc(veiculo.placa)}</h2>
      <p class="dialogo-explica">${esc(plano ? plano.nome : '')}${veiculo.unidade ? ' · ' + esc(veiculo.unidade) : ''} · KM atual ${esc(kmTxt(kmAtual))}</p>
      <form novalidate>
        <p class="erro-form oculto" role="alert"></p>
        <div class="grade-form">
          <label class="campo-form largo"><span>Revisão</span><select name="rev">${opcoes.map((r) => '<option value="' + chave(r) + '"' + (r === atual ? ' selected' : '') + '>' +
            esc(rotuloItem(r.item, r.km_previsto)) + ' — ' + esc(SITUACOES[situacao(r, kmAtual, plano && plano.aviso_km)].rot) + '</option>').join('')}</select></label>
          <label class="campo-form"><span>Situação</span><select name="estado">
            <option value="enviada">Adicionado à programação</option><option value="realizada">Realizada</option>
            <option value="perdida">Perdida (não foi feita)</option><option value="prevista">Prevista (reabrir)</option></select></label>
          ${configurar ? '<label class="campo-form"><span>KM previsto</span><input name="previsto" inputmode="numeric" autocomplete="off"></label>' : ''}
          <label class="campo-form mn-so-realizada"><span>KM em que foi feita</span><input name="km" inputmode="numeric" autocomplete="off" placeholder="Ex.: 125.300"></label>
          <label class="campo-form mn-so-realizada"><span>Data em que foi feita</span><input name="data" type="date" max="${hojeIso()}"></label>
          <label class="campo-form largo"><span>Observação</span><textarea name="obs" maxlength="500" rows="3" placeholder="Ex.: trocar só motor e diferencial (caixa trocada com 975 mil)"></textarea></label>
        </div>
        <div class="dialogo-acoes">
          <button type="button" class="btn" data-cancelar>Cancelar</button>
          <button type="submit" class="btn btn-principal">Gravar</button>
        </div>
      </form>`);
    const f = dlg.querySelector('form'), erro = dlg.querySelector('.erro-form');
    const escolhida = () => opcoes.find((r) => chave(r) === f.rev.value);
    function mostrar() { dlg.querySelectorAll('.mn-so-realizada').forEach((e) => e.classList.toggle('oculto', f.estado.value !== 'realizada')); }
    function preencher() {
      const r = escolhida();
      f.estado.value = r.estado === 'prevista' ? (o.estadoSugerido || 'enviada') : r.estado;
      if (f.previsto) f.previsto.value = fmt.int(r.km_previsto);
      f.km.value = r.km_realizado ? fmt.int(r.km_realizado) : (Number(kmAtual) > 0 ? fmt.int(kmAtual) : '');
      f.data.value = r.data_realizada || hojeIso();
      f.obs.value = r.observacao || '';
      mostrar();
    }
    f.rev.addEventListener('change', preencher);
    f.estado.addEventListener('change', mostrar);
    dlg.querySelector('[data-cancelar]').addEventListener('click', () => dlg.close());
    dlg.addEventListener('close', () => resolver(gravou));
    preencher();
    f.addEventListener('submit', async (e) => {
      e.preventDefault();
      const r = escolhida(), estado = f.estado.value;
      const previsto = f.previsto ? lerKm(f.previsto.value) : r.km_previsto;
      const km = lerKm(f.km.value);
      erro.classList.add('oculto');
      if (!previsto) { erro.textContent = 'Informe o KM previsto.'; erro.classList.remove('oculto'); return; }
      if (estado === 'realizada' && (!km || !f.data.value)) { erro.textContent = 'Informe o KM e a data em que a revisão foi feita.'; erro.classList.remove('oculto'); return; }
      const b = f.querySelector('[type=submit]');
      b.disabled = true;
      try {
        await enviarManutencao({ acao: 'revisao', revisao: { placa: veiculo.placa, item_id: r.item_id, ciclo: r.ciclo, km_previsto: previsto, estado,
          km_realizado: estado === 'realizada' ? km : null, data_realizada: estado === 'realizada' ? f.data.value : null, observacao: f.obs.value.trim() || null } });
        gravou = true;
        dlg.close();
      } catch (x) {
        if (x.message !== 'sessão') { erro.textContent = x.message; erro.classList.remove('oculto'); }
      } finally { b.disabled = false; }
    });
  });
}

// Revisões da placa (todas). o = {obter: () => ({veiculo, plano, guardadas, kmAtual, diaKm}), registrar, configurar, aoMudar, aviso}
export function abrirRevisoesPlaca(o) {
  const dlg = novaJanela('dialogo-largo mn-placa', `
    <h2 class="mn-placa-titulo"></h2>
    <p class="dialogo-explica mn-placa-info"></p>
    <div class="tabela-rolagem"><table class="dados mn-tabela-placa"></table></div>
    <p class="nota">As revisões "pelo plano" seguem o plano a partir da última registrada.${o.configurar ? ' O lápis muda a situação e o KM previsto; a lixeira desfaz o registro (a revisão volta ao que o plano diz).' : ''}</p>
    <div class="dialogo-acoes"><button type="button" class="btn" data-fechar>Fechar</button></div>`);
  dlg.querySelector('[data-fechar]').addEventListener('click', () => dlg.close());
  let lista = [], atualCtx = null;
  const sitDe = (r) => situacao(r, atualCtx.kmAtual, atualCtx.plano && atualCtx.plano.aviso_km);
  const t = tabelaOrdenavel(dlg.querySelector('.mn-tabela-placa'), {
    colunas: [
      { id: 'rev', rot: 'Revisão', v: (r) => r.km_previsto, html: (r) => '<strong>' + esc(r.item ? r.item.seq : '—') + '</strong>' + (r.virtual ? '<small class="cidade-linha">pelo plano</small>' : '') },
      { id: 'prev', rot: 'KM previsto', n: true, v: (r) => r.km_previsto, html: (r) => fmt.int(r.km_previsto) },
      { id: 'sit', rot: 'Situação', v: (r) => SITUACOES[sitDe(r)].ordem, html: (r) => seloSituacao(sitDe(r)) },
      { id: 'feita', rot: 'Feita com', n: true, v: (r) => r.km_realizado, html: (r) => (r.km_realizado ? '<span class="' + (feitaDepois(r) ? 'mn-depois' : '') + '" title="' +
        (feitaDepois(r) ? 'Feita ' + fmt.int(r.km_realizado - r.km_previsto) + ' km depois do previsto' : '') + '">' + fmt.int(r.km_realizado) + '</span>' +
        (r.data_realizada ? '<small class="cidade-linha">' + esc(dataBR(r.data_realizada)) + '</small>' : '') : '—') },
      { id: 'obs', rot: 'Observação', v: (r) => r.observacao || '', html: (r) => (r.observacao ? '<span class="mn-obs">' + esc(r.observacao) + '</span>' : '<span class="sem-dado">—</span>') },
      ...(o.registrar ? [{ id: 'acoes', rot: 'Ações', v: null, html: (r) => '<span class="mn-acoes"><button type="button" class="btn-lixeira btn-editar" data-editar="' + lista.indexOf(r) +
        '" aria-label="Registrar a revisão ' + esc(r.item ? r.item.seq : '') + ' de ' + fmt.int(r.km_previsto) + ' km" title="Registrar / editar"><svg aria-hidden="true"><use href="#i-lapis"/></svg></button>' +
        (o.configurar && !r.virtual ? '<button type="button" class="btn-lixeira" data-voltar="' + lista.indexOf(r) + '" aria-label="Desfazer o registro da revisão de ' + fmt.int(r.km_previsto) +
          ' km" title="Desfazer o registro (volta ao que o plano diz)"><svg aria-hidden="true"><use href="#i-lixeira"/></svg></button>' : '') + '</span>' }] : []),
    ],
    padrao: { campo: 'prev', dir: 1 },
    vazio: 'Esta placa não tem revisões pelo plano.',
    classeLinha: (r) => (r.virtual ? 'mn-virtual' : ''),
  });
  function desenhar() {
    atualCtx = o.obter();
    const { veiculo, plano, guardadas, kmAtual, diaKm } = atualCtx;
    lista = revisoesDaPlaca(plano, veiculo, guardadas, kmAtual);
    dlg.querySelector('.mn-placa-titulo').textContent = 'Revisões · ' + veiculo.placa;
    dlg.querySelector('.mn-placa-info').textContent = [plano ? plano.nome : 'sem plano', veiculo.unidade, [veiculo.marca, veiculo.modelo].filter(Boolean).join(' '),
      'KM atual ' + kmTxt(kmAtual) + (diaKm !== null && diaKm !== undefined ? ' (' + fmtDia(diaKm) + ')' : ''), plano ? 'aviso ' + fmt.int(plano.aviso_km) + ' km antes' : '']
      .filter(Boolean).join(' · ');
    t.atualizar(lista);
  }
  dlg.addEventListener('click', async (e) => {
    const ed = e.target.closest('[data-editar]'), vo = e.target.closest('[data-voltar]');
    if (ed) {
      const r = lista[Number(ed.dataset.editar)];
      const { veiculo, plano, kmAtual } = atualCtx;
      if (await abrirRegistro({ veiculo, plano, kmAtual, revisao: r, lista, configurar: o.configurar })) { await o.aoMudar(); desenhar(); }
    } else if (vo) {
      const r = lista[Number(vo.dataset.voltar)];
      if (!(await confirmar('Desfazer o registro da revisão ' + (r.item ? r.item.seq : '') + ' de ' + fmt.int(r.km_previsto) + ' km? Ela volta ao que o plano diz.'))) return;
      try {
        await enviarManutencao({ acao: 'excluir-revisao', placa: atualCtx.veiculo.placa, item_id: r.item_id, ciclo: r.ciclo });
        await o.aoMudar(); desenhar();
      } catch (x) { if (x.message !== 'sessão' && o.aviso) o.aviso(x.message); }
    }
  });
  desenhar();
  return dlg;
}
