// Manutenção > Planos de preventiva (01/12/2026; usuário: "vamos fazer uma tela de configuração que vamos conseguir configurar a manutenção
// de cada carro como conseguimos fazer isso na planilha, mas não quero que no site seja em forma de planilha também, e quero que também
// tenha como configurar cada manutenção, por exemplo a manutenção de X KM de um carro vai usar X, Y e Z produtos").
//  - Planos (antes, uma aba da planilha por grupo de modelos): revisões com nome (SEQ 001, R, X...), KM, "só na 1ª volta" (SEQ 000),
//    descrição e produtos de cada uma; aviso em km (quando a revisão vira "Próxima" no acompanhamento).
//  - Placas: plano, unidade, marca/modelo, KM de início (placa sem revisão registrada), dentro ou fora do controle; "Revisões" abre
//    todas as revisões da placa (situação e KM previsto de cada uma, que pode ser diferente do plano).
// Edição: permissão manutencao-planos-editar. Dados em /api/manutencao (D1, migração 0041).
// 01/12/2026 (usuário: "Faça o mesmo nos Planos de preventiva"): unidade de cada placa = a do cadastro de placas (vem da API), filtro
// "Unidade" nas placas e placa nova já entra na unidade do cadastro.
// 01/12/2026 (usuário): as duas listas sem rolagem lateral e com rolagem própria, como o Acompanhamento (gestao.css .mn-rolagem/.mn-tabela).
import { carregarDados, fmt, esc } from '../lib/dados.js';
import { tabelaOrdenavel } from '../lib/tabela.js';
import { confirmar } from '../lib/confirmar.js';
import { itensDoPlano, kmAtualPorPlaca } from '../lib/manutencao.js';
import { buscarManutencao, enviarManutencao, abrirRevisoesPlaca, kmTxt } from '../lib/manutencao-ui.js';

const lerInteiro = (s) => { const t = String(s ?? '').replace(/\D/g, ''); return t ? Number(t) : null; };
const lerDecimal = (s) => { const t = String(s ?? '').trim().replace(/\./g, '').replace(',', '.'); return t === '' ? null : Number(t); };
const mil = (km) => (km % 1000 === 0 ? fmt.int(km / 1000) + ' mil' : fmt.int(km)) + ' km';

export async function montar(ctx) {
  const { pagina } = ctx;
  pagina.innerHTML = '<div class="carregando"><div class="giro"></div>Carregando os planos de preventiva…</div>';
  let info, dados;
  try {
    [info, dados] = await Promise.all([buscarManutencao(), carregarDados({ tempoReal: true }).catch(() => null)]);
  } catch (e) {
    if (e.message !== 'sessão') pagina.innerHTML = '<div class="vazio">' + esc(e.message) + ' Recarregue a página para tentar de novo.</div>';
    return {};
  }
  const kms = kmAtualPorPlaca(dados ? dados.linhas : [], info.ajustes);   // km real (com a virada de 1 milhão)
  const editar = info.pode.configurar;
  const filtro = { plano: '', unidade: '', busca: '' };
  const SEM_UNIDADE = '(sem unidade)';

  pagina.innerHTML = `
    <section class="painel painel-tabela">
      <div class="painel-cab"><h2>Planos por modelo</h2><span class="conta" id="mpl-conta"></span>
        ${editar ? '<button type="button" class="btn btn-principal" id="mpl-novo"><svg aria-hidden="true"><use href="#i-mais"/></svg><span class="txt">Novo plano</span></button>' : ''}</div>
      <p class="nota">Cada plano é a sequência de revisões que se repete (o ciclo é a maior delas). A revisão vira "Próxima" no acompanhamento quando falta menos que o aviso.</p>
      <div class="tabela-rolagem mn-rolagem"><table class="dados mn-tabela" id="mpl-planos"></table></div>
    </section>
    <section class="painel painel-tabela">
      <div class="painel-cab"><h2>Placas no controle</h2><span class="conta" id="mpv-conta"></span>
        ${editar ? '<button type="button" class="btn btn-principal" id="mpv-nova"><svg aria-hidden="true"><use href="#i-mais"/></svg><span class="txt">Adicionar placa</span></button>' : ''}</div>
      <div class="tabela-ferramentas mn-ferramentas">
        <label class="campo-form"><span>Plano</span><select id="mpv-plano"><option value="">Todos os planos</option></select></label>
        <label class="campo-form"><span>Unidade</span><select id="mpv-unidade"><option value="">Todas as unidades</option></select></label>
        <label class="campo-form"><span>Buscar</span><input id="mpv-busca" type="search" autocomplete="off" placeholder="Placa, unidade ou modelo"></label>
      </div>
      <div class="tabela-rolagem mn-rolagem"><table class="dados mn-tabela" id="mpv-placas"></table></div>
    </section>
    <datalist id="mpv-placas-lista"></datalist><datalist id="mpv-unidades"></datalist>`;
  const el = (id) => pagina.querySelector('#' + id);
  const planoDe = (id) => info.planos.find((p) => p.id === id) || null;
  const placasDoPlano = (id) => info.veiculos.filter((v) => v.plano_id === id);
  const guardadasDe = (placa) => info.revisoes.filter((r) => r.placa === placa);

  const tPlanos = tabelaOrdenavel(el('mpl-planos'), {
    colunas: [
      { id: 'nome', rot: 'Plano', v: (p) => p.nome, html: (p) => '<strong>' + esc(p.nome) + '</strong>' + (p.marca ? '<small class="cidade-linha">' + esc(p.marca) + '</small>' : '') },
      { id: 'modelos', rot: 'Modelos', v: (p) => p.modelos || '', html: (p) => esc(p.modelos || '—') },
      { id: 'revisoes', rot: 'Revisões', n: true, v: (p) => p.itens.length, html: (p) => {
        const { itens, ciclo } = itensDoPlano(p);
        return fmt.int(itens.length) + '<small class="cidade-linha">' + esc(itens.slice(0, 4).map((it) => it.seq + ' ' + mil(it.km)).join(' · ') + (itens.length > 4 ? ' …' : '')) +
          (ciclo ? ' · ciclo ' + esc(mil(ciclo)) : '') + '</small>';
      } },
      { id: 'aviso', rot: 'Aviso', n: true, v: (p) => p.aviso_km, html: (p) => esc(kmTxt(p.aviso_km)) + '<small class="cidade-linha">antes</small>' },
      { id: 'placas', rot: 'Placas', n: true, v: (p) => placasDoPlano(p.id).length, html: (p) => fmt.int(placasDoPlano(p.id).length) },
      ...(editar ? [{ id: 'acoes', rot: 'Ações', v: null, html: (p) => '<span class="mn-acoes"><button type="button" class="btn-lixeira btn-editar" data-plano="' + p.id +
        '" aria-label="Editar o plano ' + esc(p.nome) + '" title="Editar"><svg aria-hidden="true"><use href="#i-lapis"/></svg></button>' +
        (placasDoPlano(p.id).length ? '' : '<button type="button" class="btn-lixeira" data-excluir-plano="' + p.id + '" aria-label="Excluir o plano ' + esc(p.nome) +
          '" title="Excluir"><svg aria-hidden="true"><use href="#i-lixeira"/></svg></button>') + '</span>' }] : []),
    ],
    padrao: { campo: 'nome', dir: 1 },
    vazio: 'Nenhum plano ainda.',
  });
  const tPlacas = tabelaOrdenavel(el('mpv-placas'), {
    colunas: [
      { id: 'placa', rot: 'Placa', v: (v) => v.placa, html: (v) => '<strong>' + esc(v.placa) + '</strong>' + (v.ativo ? '' : '<small class="cidade-linha mn-passou">fora do controle</small>') },
      { id: 'plano', rot: 'Plano', v: (v) => (planoDe(v.plano_id) || {}).nome || '', html: (v) => esc((planoDe(v.plano_id) || {}).nome || '—') },
      { id: 'unidade', rot: 'Unidade', v: (v) => v.unidade || '', html: (v) => esc(v.unidade || '—') },
      { id: 'modelo', rot: 'Marca e modelo', v: (v) => [v.marca, v.modelo].filter(Boolean).join(' '), html: (v) => esc([v.marca, v.modelo].filter(Boolean).join(' ') || '—') },
      { id: 'km', rot: 'KM atual', n: true, v: (v) => (kms.get(v.placa) || {}).km ?? null, html: (v) => esc(kmTxt((kms.get(v.placa) || {}).km ?? null)) },
      { id: 'inicio', rot: 'KM de início', n: true, v: (v) => v.km_inicio, html: (v) => (v.km_inicio ? fmt.int(v.km_inicio) : '<span class="sem-dado">—</span>') },
      { id: 'reg', rot: 'Revisões registradas', n: true, v: (v) => guardadasDe(v.placa).length, html: (v) => fmt.int(guardadasDe(v.placa).length) },
      { id: 'acoes', rot: 'Ações', v: null, html: (v) => '<span class="mn-acoes"><button type="button" class="btn mn-btn-reg" data-revisoes="' + esc(v.placa) + '">Revisões</button>' +
        (editar ? '<button type="button" class="btn-lixeira btn-editar" data-placa="' + esc(v.placa) + '" aria-label="Editar a placa ' + esc(v.placa) + '" title="Editar"><svg aria-hidden="true"><use href="#i-lapis"/></svg></button>' +
          '<button type="button" class="btn-lixeira" data-remover="' + esc(v.placa) + '" aria-label="Remover a placa ' + esc(v.placa) + ' do controle" title="Remover do controle"><svg aria-hidden="true"><use href="#i-lixeira"/></svg></button>' : '') + '</span>' },
    ],
    padrao: { campo: 'placa', dir: 1 },
    vazio: 'Nenhuma placa com esse filtro.',
    classeLinha: (v) => (v.ativo ? '' : 'mn-inativa'),
  });

  function desenhar() {
    el('mpl-conta').textContent = fmt.int(info.planos.length) + (info.planos.length === 1 ? ' plano' : ' planos');
    tPlanos.atualizar(info.planos);
    el('mpv-plano').innerHTML = '<option value="">Todos os planos</option>' + info.planos.map((p) => '<option value="' + p.id + '"' + (String(p.id) === filtro.plano ? ' selected' : '') + '>' + esc(p.nome) + '</option>').join('');
    // unidade: a do cadastro de placas (como no Acompanhamento de preventivas); placa sem unidade fica em "(sem unidade)"
    const unidades = [...new Set(info.veiculos.map((v) => v.unidade || SEM_UNIDADE))].sort((a, b) => a.localeCompare(b, 'pt-BR'));
    if (filtro.unidade && !unidades.includes(filtro.unidade)) filtro.unidade = '';
    el('mpv-unidade').innerHTML = '<option value="">Todas as unidades</option>' + unidades.map((u) => '<option value="' + esc(u) + '"' + (u === filtro.unidade ? ' selected' : '') + '>' + esc(u) + '</option>').join('');
    const t = filtro.busca.trim().toUpperCase();
    const ls = info.veiculos.filter((v) => (!filtro.plano || String(v.plano_id) === filtro.plano) &&
      (!filtro.unidade || (v.unidade || SEM_UNIDADE) === filtro.unidade) &&
      (!t || [v.placa, v.unidade, v.marca, v.modelo].some((x) => String(x || '').toUpperCase().includes(t))));
    el('mpv-conta').textContent = fmt.int(ls.length) + (ls.length === 1 ? ' placa' : ' placas');
    tPlacas.atualizar(ls);
    el('mpv-placas-lista').innerHTML = [...kms.keys()].filter((p) => !info.veiculos.some((v) => v.placa === p)).sort().map((p) => '<option value="' + esc(p) + '">').join('');
    el('mpv-unidades').innerHTML = [...new Set(info.veiculos.map((v) => v.unidade).filter(Boolean))].sort().map((u) => '<option value="' + esc(u) + '">').join('');
  }
  async function recarregar() {
    try { info = await buscarManutencao(); desenhar(); } catch (e) { if (e.message !== 'sessão') ctx.aviso(e.message); }
  }
  ctx.definirSub(fmt.int(info.veiculos.filter((v) => v.ativo).length) + ' placas em ' + info.planos.length + ' planos. O acompanhamento da equipe fica em "Acompanhamento de preventivas".');

  // ---------- janela do plano: revisões e produtos ----------
  function abrirPlano(p) {
    const itens = (p ? p.itens : [{ seq: 'SEQ 001', km: 10000, so_primeira: false, descricao: '', produtos: [] }])
      .map((it) => ({ ...it, produtos: (it.produtos || []).map((x) => ({ ...x })), aberto: false }));
    const dlg = document.createElement('dialog');
    dlg.className = 'dialogo dialogo-largo mn-plano-dlg';
    dlg.innerHTML = `
      <h2>${p ? 'Editar plano' : 'Novo plano'}</h2>
      <form novalidate>
        <p class="erro-form oculto" role="alert"></p>
        <div class="grade-form">
          <label class="campo-form largo"><span>Nome do plano</span><input name="nome" maxlength="80" autocomplete="off" placeholder="Ex.: 28.480 Meteor" required></label>
          <label class="campo-form"><span>Marca</span><input name="marca" maxlength="60" autocomplete="off"></label>
          <label class="campo-form"><span>Modelos</span><input name="modelos" maxlength="200" autocomplete="off" placeholder="Ex.: 28460, 28480"></label>
          <label class="campo-form"><span>Avisar quantos km antes</span><input name="aviso" inputmode="numeric" autocomplete="off"></label>
        </div>
        <h3 class="mn-sub">Revisões do plano</h3>
        <p class="nota">Em ordem de KM. "Só na 1ª volta" é a revisão que não se repete no ciclo (ex.: SEQ 000 do amaciamento). Em cada revisão, os produtos que ela usa.</p>
        <ol class="mn-itens"></ol>
        <button type="button" class="btn" data-add-item><svg aria-hidden="true"><use href="#i-mais"/></svg>Adicionar revisão</button>
        <div class="dialogo-acoes">
          <button type="button" class="btn" data-cancelar>Cancelar</button>
          <button type="submit" class="btn btn-principal">Gravar plano</button>
        </div>
      </form>`;
    document.body.appendChild(dlg);
    dlg.addEventListener('close', () => dlg.remove());
    const f = dlg.querySelector('form'), erro = dlg.querySelector('.erro-form'), lista = dlg.querySelector('.mn-itens');
    f.nome.value = p ? p.nome : ''; f.marca.value = p ? p.marca || '' : ''; f.modelos.value = p ? p.modelos || '' : '';
    f.aviso.value = fmt.int(p ? p.aviso_km : 5000);
    function desenharItens() {
      lista.innerHTML = itens.map((it, i) => `
        <li class="mn-item" data-i="${i}">
          <div class="mn-item-linha">
            <label class="campo-form"><span>Revisão</span><input data-campo="seq" maxlength="20" value="${esc(it.seq)}" autocomplete="off"></label>
            <label class="campo-form"><span>KM</span><input data-campo="km" inputmode="numeric" value="${it.km ? esc(fmt.int(it.km)) : ''}" autocomplete="off"></label>
            <label class="campo-form mn-item-desc"><span>Descrição</span><input data-campo="descricao" maxlength="200" value="${esc(it.descricao || '')}" autocomplete="off"></label>
            <label class="mn-check"><input type="checkbox" data-campo="so_primeira"${it.so_primeira ? ' checked' : ''}> Só na 1ª volta</label>
            <button type="button" class="btn mn-btn-prod" data-produtos="${i}" aria-expanded="${it.aberto}">Produtos (${it.produtos.length})</button>
            <button type="button" class="btn-lixeira" data-tirar="${i}" aria-label="Tirar a revisão ${esc(it.seq)} do plano" title="Tirar do plano"><svg aria-hidden="true"><use href="#i-lixeira"/></svg></button>
          </div>
          <div class="mn-produtos${it.aberto ? '' : ' oculto'}">
            ${it.produtos.map((pr, j) => `<div class="mn-produto" data-j="${j}">
              <label class="campo-form"><span>Produto</span><input data-prod="nome" maxlength="120" value="${esc(pr.nome || '')}" autocomplete="off" placeholder="Ex.: Óleo motor 15W40"></label>
              <label class="campo-form"><span>Quantidade</span><input data-prod="quantidade" inputmode="decimal" value="${pr.quantidade === null || pr.quantidade === undefined ? '' : esc(String(pr.quantidade).replace('.', ','))}" autocomplete="off"></label>
              <label class="campo-form"><span>Unidade</span><input data-prod="unidade" maxlength="20" value="${esc(pr.unidade || '')}" autocomplete="off" placeholder="L, un, kg"></label>
              <button type="button" class="btn-lixeira" data-tirar-prod="${j}" aria-label="Tirar o produto ${esc(pr.nome || '')}" title="Tirar o produto"><svg aria-hidden="true"><use href="#i-lixeira"/></svg></button>
            </div>`).join('')}
            <button type="button" class="btn" data-add-prod="${i}"><svg aria-hidden="true"><use href="#i-mais"/></svg>Adicionar produto</button>
          </div>
        </li>`).join('');
    }
    desenharItens();
    lista.addEventListener('input', (e) => {
      const li = e.target.closest('[data-i]');
      if (!li) return;
      const it = itens[Number(li.dataset.i)];
      if (e.target.dataset.campo) {
        const c = e.target.dataset.campo;
        it[c] = c === 'so_primeira' ? e.target.checked : c === 'km' ? lerInteiro(e.target.value) : e.target.value;
      } else if (e.target.dataset.prod) {
        const pr = it.produtos[Number(e.target.closest('[data-j]').dataset.j)], c = e.target.dataset.prod;
        pr[c] = c === 'quantidade' ? lerDecimal(e.target.value) : e.target.value;
      }
    });
    lista.addEventListener('change', (e) => { if (e.target.dataset.campo === 'so_primeira') itens[Number(e.target.closest('[data-i]').dataset.i)].so_primeira = e.target.checked; });
    dlg.addEventListener('click', async (e) => {
      const b = e.target.closest('button');
      if (!b) return;
      if (b.dataset.cancelar !== undefined) dlg.close();
      else if (b.dataset.addItem !== undefined) {
        const kmsItens = itens.map((it) => it.km || 0).sort((a, c) => a - c);
        const ult = kmsItens[kmsItens.length - 1] || 0, passo = kmsItens.length > 1 ? ult - kmsItens[kmsItens.length - 2] : 10000;
        itens.push({ seq: 'SEQ 001', km: ult + (passo || 10000), so_primeira: false, descricao: '', produtos: [], aberto: false });
        desenharItens();
      } else if (b.dataset.tirar !== undefined) {
        const it = itens[Number(b.dataset.tirar)];
        if (!(await confirmar('Tirar a revisão ' + it.seq + ' (' + mil(it.km || 0) + ') do plano?'))) return;
        itens.splice(Number(b.dataset.tirar), 1); desenharItens();
      } else if (b.dataset.produtos !== undefined) {
        const it = itens[Number(b.dataset.produtos)]; it.aberto = !it.aberto; desenharItens();
      } else if (b.dataset.addProd !== undefined) {
        const it = itens[Number(b.dataset.addProd)]; it.produtos.push({ nome: '', quantidade: null, unidade: '' }); it.aberto = true; desenharItens();
      } else if (b.dataset.tirarProd !== undefined) {
        const it = itens[Number(b.closest('[data-i]').dataset.i)]; it.produtos.splice(Number(b.dataset.tirarProd), 1); desenharItens();
      }
    });
    f.addEventListener('submit', async (e) => {
      e.preventDefault();
      erro.classList.add('oculto');
      const corpo = { id: p ? p.id : undefined, nome: f.nome.value.trim(), marca: f.marca.value.trim() || null, modelos: f.modelos.value.trim() || null,
        aviso_km: lerInteiro(f.aviso.value) ?? 0, ativo: p ? p.ativo : true,
        itens: [...itens].sort((a, b) => (a.km || 0) - (b.km || 0)).map((it) => ({ id: it.id, seq: String(it.seq || '').trim(), km: it.km, so_primeira: !!it.so_primeira,
          descricao: String(it.descricao || '').trim() || null,
          produtos: it.produtos.filter((pr) => String(pr.nome || '').trim()).map((pr) => ({ nome: pr.nome.trim(), quantidade: Number.isFinite(pr.quantidade) ? pr.quantidade : null,
            unidade: String(pr.unidade || '').trim() || null })) })) };
      const sub = f.querySelector('[type=submit]');
      sub.disabled = true;
      try {
        await enviarManutencao({ acao: 'plano', plano: corpo });
        dlg.close();
        await recarregar();
        ctx.aviso('Plano "' + corpo.nome + '" gravado.');
      } catch (x) {
        if (x.message !== 'sessão') { erro.textContent = x.message; erro.classList.remove('oculto'); }
      } finally { sub.disabled = false; }
    });
    dlg.showModal();
  }

  // ---------- janela da placa ----------
  function abrirPlaca(v) {
    const dlg = document.createElement('dialog');
    dlg.className = 'dialogo';
    dlg.innerHTML = `
      <h2>${v ? 'Editar placa ' + esc(v.placa) : 'Adicionar placa ao controle'}</h2>
      <form novalidate>
        <p class="erro-form oculto" role="alert"></p>
        <div class="grade-form">
          <label class="campo-form"><span>Placa</span><input name="placa" maxlength="8" autocomplete="off" list="mpv-placas-lista" placeholder="Ex.: TLB2I85"${v ? ' readonly' : ''}></label>
          <label class="campo-form"><span>Plano</span><select name="plano">${info.planos.map((p) => '<option value="' + p.id + '">' + esc(p.nome) + '</option>').join('')}</select></label>
          <label class="campo-form"><span>Unidade</span><input name="unidade" maxlength="40" autocomplete="off" list="mpv-unidades"></label>
          <label class="campo-form"><span>Marca</span><input name="marca" maxlength="60" autocomplete="off"></label>
          <label class="campo-form"><span>Modelo</span><input name="modelo" maxlength="60" autocomplete="off"></label>
          <label class="campo-form"><span>KM de início <small>(sem revisão registrada)</small></span><input name="inicio" inputmode="numeric" autocomplete="off"></label>
          <label class="campo-form largo"><span>Observação</span><input name="obs" maxlength="500" autocomplete="off"></label>
          <label class="mn-check largo"><input type="checkbox" name="ativo" checked> No controle de preventivas (desmarque para veículo vendido ou parado)</label>
        </div>
        <p class="nota mn-placa-km"></p>
        <div class="dialogo-acoes">
          <button type="button" class="btn" data-cancelar>Cancelar</button>
          <button type="submit" class="btn btn-principal">Gravar placa</button>
        </div>
      </form>`;
    document.body.appendChild(dlg);
    dlg.addEventListener('close', () => dlg.remove());
    const f = dlg.querySelector('form'), erro = dlg.querySelector('.erro-form');
    if (v) {
      f.placa.value = v.placa; f.plano.value = String(v.plano_id); f.unidade.value = v.unidade || ''; f.marca.value = v.marca || ''; f.modelo.value = v.modelo || '';
      f.inicio.value = v.km_inicio ? fmt.int(v.km_inicio) : ''; f.obs.value = v.observacao || ''; f.ativo.checked = v.ativo;
      // a unidade segue o cadastro da placa (Cadastros > Placas); muda-se lá
      if (v.unidade_do_cadastro) { f.unidade.readOnly = true; f.unidade.title = 'Vem do cadastro da placa (Cadastros > Placas). Para mudar, altere lá.'; }
    }
    const cad = info.unidades_cadastro || {};
    const mostrarKm = () => {
      const p = f.placa.value.toUpperCase().replace(/[^A-Z0-9]/g, ''), k = kms.get(p);
      dlg.querySelector('.mn-placa-km').textContent = k ? 'KM atual pelos abastecimentos: ' + fmt.int(k.km) + '.' : '';
      // placa nova que está no cadastro: entra na unidade do cadastro (só leitura)
      if (!v) {
        const tem = Object.prototype.hasOwnProperty.call(cad, p);
        if (tem) f.unidade.value = cad[p] || '';
        f.unidade.readOnly = tem;
        f.unidade.title = tem ? 'Vem do cadastro da placa (Cadastros > Placas). Para mudar, altere lá.' : '';
      }
    };
    f.placa.addEventListener('input', mostrarKm); mostrarKm();
    dlg.querySelector('[data-cancelar]').addEventListener('click', () => dlg.close());
    f.addEventListener('submit', async (e) => {
      e.preventDefault();
      erro.classList.add('oculto');
      const placa = f.placa.value.toUpperCase().replace(/[^A-Z0-9]/g, '');
      if (!v && info.veiculos.some((x) => x.placa === placa)) { erro.textContent = 'Essa placa já está no controle.'; erro.classList.remove('oculto'); return; }
      const sub = f.querySelector('[type=submit]');
      sub.disabled = true;
      try {
        await enviarManutencao({ acao: 'veiculo', veiculo: { placa, plano_id: Number(f.plano.value), unidade: f.unidade.value.trim() || null, marca: f.marca.value.trim() || null,
          modelo: f.modelo.value.trim() || null, km_inicio: lerInteiro(f.inicio.value) ?? 0, ativo: f.ativo.checked, observacao: f.obs.value.trim() || null } });
        dlg.close();
        await recarregar();
        ctx.aviso('Placa ' + placa + ' gravada.');
      } catch (x) {
        if (x.message !== 'sessão') { erro.textContent = x.message; erro.classList.remove('oculto'); }
      } finally { sub.disabled = false; }
    });
    dlg.showModal();
  }

  // ---------- eventos ----------
  if (editar) {
    el('mpl-novo').addEventListener('click', () => abrirPlano(null));
    el('mpv-nova').addEventListener('click', () => (info.planos.length ? abrirPlaca(null) : ctx.aviso('Crie um plano antes de adicionar placas.')));
  }
  el('mpl-planos').addEventListener('click', async (e) => {
    const ed = e.target.closest('[data-plano]'), ex = e.target.closest('[data-excluir-plano]');
    if (ed) abrirPlano(planoDe(Number(ed.dataset.plano)));
    else if (ex) {
      const p = planoDe(Number(ex.dataset.excluirPlano));
      if (!(await confirmar('Excluir o plano "' + p.nome + '"?'))) return;
      try { await enviarManutencao({ acao: 'excluir-plano', id: p.id }); await recarregar(); } catch (x) { if (x.message !== 'sessão') ctx.aviso(x.message); }
    }
  });
  el('mpv-placas').addEventListener('click', async (e) => {
    const rv = e.target.closest('[data-revisoes]'), ed = e.target.closest('[data-placa]'), rm = e.target.closest('[data-remover]');
    if (rv) {
      const placa = rv.dataset.revisoes;
      abrirRevisoesPlaca({ obter: () => {
        const vv = info.veiculos.find((x) => x.placa === placa), k = kms.get(placa);
        return { veiculo: vv, plano: planoDe(vv.plano_id), guardadas: guardadasDe(placa), kmAtual: k ? k.km : null, diaKm: k ? k.dia : null };
      }, registrar: info.pode.registrar, configurar: editar, aoMudar: recarregar, aviso: ctx.aviso });
    } else if (ed) abrirPlaca(info.veiculos.find((x) => x.placa === ed.dataset.placa));
    else if (rm) {
      const placa = rm.dataset.remover, n = guardadasDe(placa).length;
      if (!(await confirmar('Remover a placa ' + placa + ' do controle de preventivas?' + (n ? ' As ' + n + ' revisões registradas dela também saem. Para só pausar, edite e desmarque "No controle".' : '')))) return;
      try { await enviarManutencao({ acao: 'remover-veiculo', placa }); await recarregar(); } catch (x) { if (x.message !== 'sessão') ctx.aviso(x.message); }
    }
  });
  el('mpv-plano').addEventListener('change', (e) => { filtro.plano = e.target.value; desenhar(); });
  el('mpv-unidade').addEventListener('change', (e) => { filtro.unidade = e.target.value; desenhar(); });
  el('mpv-busca').addEventListener('input', (e) => { filtro.busca = e.target.value; desenhar(); });

  desenhar();
  return {};
}
