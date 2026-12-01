// Operacional > Controle de Hodômetro (01/12/2026; usuário: "Alguns carros como o HFD9565 já viraram o hodômetro (mais de 1 milhão de KM),
// faça com que isso seja ligado ao KM do carro. Pra isso crie uma tela nova que me permite fazer esse controle dos KM's dos carros, o nome
// pode ser "Controle de Hodômetro", coloca no grupo operacional e nele vou poder editar os KM's e "virar" esse KM após o 1 milhão").
// Uma linha por placa: hodômetro do painel (último abastecimento), ajustes e o KM real (painel + ajustes; lib/hodometro.js). Na placa:
//  - Virar o hodômetro: +1.000.000 a partir de um dia (padrão: o dia da queda que parece virada, ou desde a 1ª leitura);
//  - Ajustar o KM: informa o KM real de hoje e o portal guarda a diferença a partir de um dia (ex.: painel trocado);
//  - remover um ajuste. Avisos: queda que parece virada e preventiva acima de 1 milhão com o KM abaixo.
// O KM real vale na Consulta de KM e na manutenção preventiva. Dados: /api/hodometro (tabela km_viradas, migração 0042).
import { carregarDados, fmt, esc, fmtDia, diaIso, isoParaDia } from '../lib/dados.js';
import { tabelaOrdenavel } from '../lib/tabela.js';
import { confirmar } from '../lib/confirmar.js';
import { MILHAO, kmReal, ajustesPorPlaca, pareceVirada, textoAjuste, normPlaca } from '../lib/hodometro.js';

const lerKm = (s) => { const t = String(s ?? '').replace(/\D/g, ''); return t ? Number(t) : null; };
async function api(metodo, corpo) {
  const r = await fetch('/api/hodometro', { method: metodo, credentials: 'same-origin', cache: 'no-store',
    headers: corpo ? { 'Content-Type': 'application/json' } : undefined, body: corpo ? JSON.stringify(corpo) : undefined });
  if (r.status === 401) { location.href = '/?entrar=1'; throw new Error('sessão'); }
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.erro || 'Não foi possível ' + (corpo ? 'gravar' : 'carregar') + ' (' + r.status + ').');
  return j;
}

export async function montar(ctx) {
  const { pagina } = ctx;
  pagina.innerHTML = '<div class="carregando"><div class="giro"></div>Carregando os hodômetros…</div>';
  let info, dados;
  try { [info, dados] = await Promise.all([api('GET'), carregarDados({ tempoReal: true })]); } catch (e) {
    if (e.message !== 'sessão') pagina.innerHTML = '<div class="vazio">' + esc(e.message) + ' Recarregue a página para tentar de novo.</div>';
    return {};
  }
  const editar = info.podeEditar;
  // leituras por placa, em ordem de data
  const leituras = new Map();
  for (const l of dados.linhas) {
    if (!(l.hodometro > 0)) continue;
    const p = normPlaca(l.placa);
    if (!leituras.has(p)) leituras.set(p, []);
    leituras.get(p).push(l);
  }
  for (const ls of leituras.values()) ls.sort((a, b) => a.dia - b.dia || (a.seg || 0) - (b.seg || 0));
  let placas = [];
  function montarPlacas() {
    const aj = ajustesPorPlaca(info.ajustes);
    placas = [...leituras.entries()].map(([placa, ls]) => {
      const vs = aj.get(placa) || [], ult = ls[ls.length - 1], v = (dados.veiculos && dados.veiculos[placa]) || {};
      const real = kmReal(ult.hodometro, ult.dia, vs);
      let queda = null;   // queda que parece virada, sem ajuste entre as duas leituras
      for (let i = 1; i < ls.length; i++) {
        if (pareceVirada(ls[i - 1].hodometro, ls[i].hodometro) && !vs.some((a) => a.dia >= ls[i - 1].dia && a.dia <= ls[i].dia)) queda = { antes: ls[i - 1], depois: ls[i] };
      }
      const prev = info.preventiva[placa] || null;
      const avisos = [];
      if (queda) avisos.push('o hodômetro caiu de ' + fmt.int(queda.antes.hodometro) + ' para ' + fmt.int(queda.depois.hodometro) + ' km em ' + fmtDia(queda.depois.dia) + ': parece que virou 1 milhão');
      if (prev && prev > MILHAO - 50000 && real < prev - 100000) avisos.push('a preventiva já passa de ' + fmt.int(prev) + ' km e o KM real está em ' + fmt.int(real) + ': o hodômetro pode ter virado');
      return { placa, ls, ult, vs, real, queda, prev, avisos, modelo: [v.marca, v.modelo].filter(Boolean).join(' '), unidade: v.unidade || '' };
    });
  }
  montarPlacas();

  pagina.innerHTML = `
    <section class="painel">
      <div class="painel-cab"><h2>Hodômetro de cada placa</h2></div>
      <p class="nota">O KM real é o hodômetro do último abastecimento mais os ajustes da placa (virada de 1 milhão ou KM corrigido). Ele vale na Consulta de KM e nas preventivas.</p>
      <dl class="apoio apoio-pilha" id="ho-resumo"></dl>
    </section>
    <section class="painel painel-tabela">
      <div class="painel-cab"><h2>Placas</h2><span class="conta" id="ho-conta"></span></div>
      <div class="tabela-ferramentas mn-ferramentas">
        <label class="campo-form"><span>Pesquisar placa</span><input id="ho-busca" type="search" autocomplete="off" maxlength="8" placeholder="Ex.: HFD9565"></label>
        <label class="campo-form"><span>Mostrar</span><select id="ho-mostrar"><option value="">Todas as placas</option><option value="aviso">Com aviso</option>
          <option value="ajuste">Com ajuste</option><option value="milhao">Acima de 1 milhão</option></select></label>
      </div>
      <div class="tabela-rolagem"><table class="dados" id="ho-tabela"></table></div>
    </section>`;
  const el = (id) => pagina.querySelector('#' + id);
  const t = tabelaOrdenavel(el('ho-tabela'), {
    colunas: [
      { id: 'placa', rot: 'Placa', v: (p) => p.placa, html: (p) => '<strong data-placa="' + esc(p.placa) + '">' + esc(p.placa) + '</strong><small class="cidade-linha">' + esc(p.unidade || '—') + '</small>' },
      { id: 'modelo', rot: 'Modelo', v: (p) => p.modelo, html: (p) => esc(p.modelo || '—') },
      { id: 'painel', rot: 'Hodômetro (painel)', n: true, v: (p) => p.ult.hodometro, html: (p) => fmt.int(p.ult.hodometro) + '<small class="cidade-linha">' + esc(fmtDia(p.ult.dia)) + '</small>' },
      { id: 'ajustes', rot: 'Ajustes', v: (p) => p.vs.length, html: (p) => (p.vs.length ? p.vs.map((a) => esc(textoAjuste(a)) + ' <small>desde ' + esc(fmtDia(a.dia)) + '</small>').join('<br>') : '<span class="sem-dado">—</span>') },
      { id: 'real', rot: 'KM real', n: true, v: (p) => p.real, html: (p) => '<strong>' + fmt.int(p.real) + '</strong>' },
      { id: 'aviso', rot: 'Aviso', v: (p) => p.avisos.length, html: (p) => (p.avisos.length ? '<span class="aviso-linha ho-aviso">' + esc(p.avisos.join('; ')) + '</span>' : '<span class="sem-dado">—</span>') },
      { id: 'acao', rot: 'Editar', v: null, html: (p) => '<button type="button" class="btn-lixeira btn-editar" data-editar="' + esc(p.placa) + '" aria-label="' + (editar ? 'Editar o KM de ' : 'Ver o KM de ') +
        esc(p.placa) + '" title="' + (editar ? 'Virar o hodômetro ou ajustar o KM' : 'Ver as leituras') + '"><svg aria-hidden="true"><use href="#i-lapis"/></svg></button>' },
    ],
    padrao: { campo: 'aviso', dir: -1 },
    vazio: 'Nenhuma placa com esse filtro.',
  });
  function desenhar() {
    const busca = normPlaca(el('ho-busca').value), mostrar = el('ho-mostrar').value;
    const ls = placas.filter((p) => (!busca || p.placa.includes(busca)) &&
      (!mostrar || (mostrar === 'aviso' ? p.avisos.length : mostrar === 'ajuste' ? p.vs.length : p.real >= MILHAO)));
    el('ho-conta').textContent = fmt.int(ls.length) + (ls.length === 1 ? ' placa' : ' placas');
    t.atualizar(ls);
    el('ho-resumo').innerHTML = [['Placas com hodômetro', placas.length], ['Com ajuste', placas.filter((p) => p.vs.length).length],
      ['Acima de 1 milhão', placas.filter((p) => p.real >= MILHAO).length], ['Com aviso', placas.filter((p) => p.avisos.length).length]]
      .map(([r, n]) => '<div><dt>' + esc(r) + '</dt><dd><span class="num">' + fmt.int(n) + '</span></dd></div>').join('');
  }
  ctx.definirSub('Hodômetro e KM real de cada placa, pelos abastecimentos até ' + fmtDia(dados.diaMax) + '.');

  // ---------- janela da placa ----------
  function abrirPlaca(placa) {
    const dlg = document.createElement('dialog');
    dlg.className = 'dialogo dialogo-largo ho-dlg';
    document.body.appendChild(dlg);
    dlg.addEventListener('close', () => dlg.remove());
    function desenharDlg() {
      const p = placas.find((x) => x.placa === placa);
      const ultimas = p.ls.slice(-10).reverse();
      const desdeVirada = p.queda ? p.queda.depois.dia : p.ls[0].dia;
      dlg.innerHTML = `
        <h2>KM de ${esc(p.placa)}</h2>
        <p class="dialogo-explica">${esc([p.modelo, p.unidade].filter(Boolean).join(' · '))} · painel ${esc(fmt.int(p.ult.hodometro))} km em ${esc(fmtDia(p.ult.dia))} · <strong>KM real ${esc(fmt.int(p.real))}</strong></p>
        ${p.avisos.length ? '<p class="aviso-linha">' + esc(p.avisos.join('; ')) + '.</p>' : ''}
        <h3 class="mn-sub">Ajustes</h3>
        ${p.vs.length ? '<ul class="opc-itens">' + p.vs.map((a) => '<li class="opc-item"><span class="opc-nome">' + esc(textoAjuste(a)) + ' desde ' + esc(fmtDia(a.dia)) +
          '<small>' + esc([a.motivo, a.usuario_nome ? 'por ' + a.usuario_nome : ''].filter(Boolean).join(' · ')) + '</small></span>' +
          (editar ? '<span class="opc-acoes"><button type="button" class="btn-lixeira" data-remover="' + a.dia + '" aria-label="Remover o ajuste de ' + esc(fmtDia(a.dia)) + '" title="Remover o ajuste"><svg aria-hidden="true"><use href="#i-lixeira"/></svg></button></span>' : '') +
          '</li>').join('') + '</ul>' : '<p class="nota">Nenhum ajuste: o KM real é o do painel.</p>'}
        ${editar ? `
        <p class="erro-form oculto" role="alert"></p>
        <form class="ho-form" data-acao="virar" novalidate>
          <h3 class="mn-sub">Virar o hodômetro (+1.000.000 km)</h3>
          <div class="grade-form">
            <label class="campo-form"><span>A partir de</span><input name="desde" type="date" value="${diaIso(desdeVirada)}"></label>
            <label class="campo-form"><span>Motivo</span><input name="motivo" maxlength="300" autocomplete="off" placeholder="Ex.: passou de 999.999 km"></label>
          </div>
          <p class="nota">${p.queda ? 'Sugestão: o dia em que o hodômetro caiu de ' + esc(fmt.int(p.queda.antes.hodometro)) + ' para ' + esc(fmt.int(p.queda.depois.hodometro)) + ' km.' : 'Sugestão: desde a primeira leitura do portal (' + esc(fmtDia(p.ls[0].dia)) + '), para o caminhão que já tinha virado antes.'}</p>
          <button type="submit" class="btn btn-principal">Virar o hodômetro</button>
        </form>
        <form class="ho-form" data-acao="ajustar" novalidate>
          <h3 class="mn-sub">Ajustar o KM</h3>
          <div class="grade-form">
            <label class="campo-form"><span>KM real hoje</span><input name="real" inputmode="numeric" autocomplete="off" placeholder="${esc(fmt.int(p.real))}"></label>
            <label class="campo-form"><span>A partir de</span><input name="desde" type="date" value="${diaIso(p.ult.dia)}"></label>
            <label class="campo-form largo"><span>Motivo</span><input name="motivo" maxlength="300" autocomplete="off" placeholder="Ex.: painel trocado com 350.000 km"></label>
          </div>
          <p class="nota ho-diferenca">O portal guarda a diferença entre o KM real e o do painel e soma nas leituras a partir da data.</p>
          <button type="submit" class="btn btn-principal">Ajustar o KM</button>
        </form>` : ''}
        <h3 class="mn-sub">Últimas leituras</h3>
        <div class="tabela-rolagem"><table class="dados"><thead><tr><th>Data</th><th class="n">Painel</th><th class="n">KM real</th></tr></thead><tbody>
          ${ultimas.map((l) => '<tr><td>' + esc(fmtDia(l.dia)) + '</td><td class="n">' + fmt.int(l.hodometro) + '</td><td class="n">' + fmt.int(kmReal(l.hodometro, l.dia, p.vs)) + '</td></tr>').join('')}
        </tbody></table></div>
        <div class="dialogo-acoes"><button type="button" class="btn" data-fechar>Fechar</button></div>`;
      const real = dlg.querySelector('[name=real]');
      if (real) real.addEventListener('input', () => {
        const r = lerKm(real.value);
        dlg.querySelector('.ho-diferenca').textContent = r ? 'Diferença guardada: ' + (r - p.real >= 0 ? '+' : '−') + fmt.int(Math.abs(r - p.real)) + ' km (a partir da data).'
          : 'O portal guarda a diferença entre o KM real e o do painel e soma nas leituras a partir da data.';
      });
    }
    const erro = (msg) => { const e = dlg.querySelector('.erro-form'); if (e) { e.textContent = msg; e.classList.toggle('oculto', !msg); } else ctx.aviso(msg); };
    async function gravar(corpo) {
      try {
        const j = await api('POST', { placa, ...corpo });
        info.ajustes = j.ajustes; montarPlacas(); desenhar(); desenharDlg();
        ctx.aviso('KM de ' + placa + ' atualizado.');
      } catch (x) { if (x.message !== 'sessão') erro(x.message); }
    }
    dlg.addEventListener('submit', async (e) => {
      e.preventDefault();
      const f = e.target, p = placas.find((x) => x.placa === placa);
      if (!f.desde.value) { erro('Escolha a data.'); return; }
      const dia = isoParaDia(f.desde.value);
      if (f.dataset.acao === 'virar') {
        if (!(await confirmar('Virar o hodômetro de ' + placa + ' a partir de ' + fmtDia(dia) + '? As leituras desde então passam a contar +1.000.000 km.'))) return;
        await gravar({ acao: 'virar', dia, motivo: f.motivo.value });
      } else {
        const r = lerKm(f.real.value);
        if (!r) { erro('Informe o KM real de hoje.'); return; }
        await gravar({ acao: 'ajustar', dia, km: r - p.real, motivo: f.motivo.value });
      }
    });
    dlg.addEventListener('click', async (e) => {
      if (e.target.closest('[data-fechar]')) { dlg.close(); return; }
      const rm = e.target.closest('[data-remover]');
      if (rm) {
        const dia = Number(rm.dataset.remover);
        if (!(await confirmar('Remover o ajuste de ' + placa + ' de ' + fmtDia(dia) + '?'))) return;
        await gravar({ acao: 'remover', dia });
      }
    });
    desenharDlg();
    dlg.showModal();
  }

  el('ho-busca').addEventListener('input', desenhar);
  el('ho-mostrar').addEventListener('change', desenhar);
  el('ho-tabela').addEventListener('click', (e) => {
    const b = e.target.closest('[data-editar]');
    const tr = !b && !e.target.closest('button, a, input, select') && e.target.closest('tbody tr');
    const placa = b ? b.dataset.editar : tr && tr.querySelector('[data-placa]') ? tr.querySelector('[data-placa]').dataset.placa : null;
    if (placa) abrirPlaca(placa);
  });
  desenhar();
  return {};
}
