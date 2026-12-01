"""Importa a planilha de preventivas para o portal (01/12/2026; usuário: "Sim, importar tudo").

Lê uma CÓPIA de FROTA\\Gestão de Manutenção\\Preventivas\\Controle Preventivas\\Acompanhamento Preventiva.xlsx (nunca o original) e
escreve o SQL da carga inicial das tabelas manut_* do D1 (migração 0041). Uso:
    py -I scripts/manutencao_importar.py <cópia.xlsx> <saida.sql> [km_atual.json]
    npx wrangler d1 execute gestao-combustivel --remote --file <saida.sql>

Cada aba visível = um plano (os itens vêm do cabeçalho: "SEQ 001 25 MIL", "REV R 20 MIL"); cada linha = uma placa; cada célula
de revisão com valor, cor ou comentário vira uma revisão guardada:
  fundo verde = realizada (o número é o km em que foi feita); fundo vermelho = perdida; fonte laranja (sem verde) = enviada à oficina;
  número sem cor = km previsto daquela placa; comentário = observação (fundo amarelo = tem observação); "VENDA" = placa fora do controle.
Placa sem nenhuma revisão na planilha (linha em branco): o controle começa no km atual dela (km_atual.json = {placa: último hodômetro},
o ATUAL da planilha), senão apareceriam como vencidas todas as revisões desde o zero.
O SQL apaga as tabelas manut_* antes (carga inicial: não rodar de novo depois que a equipe começar a usar as telas).
"""
import collections
import json
import re
import sys

import openpyxl

AVISO_PADRAO = 5000
AVISO_ABA = {'8.160 - 15.180 - 19.320': 1500, 'MB 1634': 1500}   # usuário: "nos carros de modelo 8.160 e MB 1634 pode deixar faltando 1.500 km"
VERDE, VERMELHO = 'FF00B050', 'FFFF0000'
CAB = re.compile(r'^\s*(?:REV\s+([A-Z])|(SEQ)\s*(\d+))\s+([\d.,]+)\s*MIL', re.I)


def cabecalho(txt):
    m = CAB.match(str(txt or ''))
    if not m:
        return None
    seq = m.group(1).upper() if m.group(1) else 'SEQ ' + m.group(3).zfill(3)
    return {'seq': seq, 'km': int(round(float(m.group(4).replace(',', '.')) * 1000))}


def cor_fundo(c):
    f = c.fill.fgColor if c.fill and c.fill.fill_type else None
    return f.rgb if f is not None and f.type == 'rgb' else None


def fonte_laranja(c):
    fc = c.font.color if c.font else None
    if fc is None:
        return False
    return (fc.type == 'theme' and fc.theme == 5) or (fc.type == 'rgb' and fc.rgb in ('FFFFC000', 'FFED7D31', 'FFFF9900'))


def placa_limpa(v):
    return re.sub(r'[^A-Z0-9]', '', str(v or '').upper())


def comentario(c):
    if not c.comment:
        return None
    t = c.comment.text.strip()
    m = re.match(r'^([^:\n]{2,40}):\s*\n(.*)$', t, re.S)
    texto, autor = (m.group(2).strip(), m.group(1).strip()) if m else (t, None)
    texto = re.sub(r'\s+', ' ', texto).strip()
    return (texto + (' (' + autor + ')' if autor else '')) if texto else None


def sql(v):
    if v is None:
        return 'NULL'
    if isinstance(v, (int, float)):
        return str(int(v))
    return "'" + str(v).replace("'", "''") + "'"


def ler(arquivo):
    wb = openpyxl.load_workbook(arquivo)
    planos, veiculos, revisoes, avisos = [], {}, [], []
    item_id = 0
    for ws in wb.worksheets:
        if ws.sheet_state != 'visible':
            continue
        hdr = [c.value for c in ws[1]]
        col = {str(h).strip().upper(): i for i, h in enumerate(hdr) if h is not None}
        if 'PLACA' not in col:
            continue
        itens = []
        for i, h in enumerate(hdr):
            cb = cabecalho(h)
            if cb:
                if any(x['km'] == cb['km'] for x in itens):
                    avisos.append('%s: km %d repetido no cabeçalho' % (ws.title, cb['km']))
                    continue
                item_id += 1
                itens.append({'id': item_id, 'col': i, 'seq': cb['seq'], 'km': cb['km'], 'so_primeira': cb['seq'] == 'SEQ 000'})
        if not itens:
            continue
        ciclo = max(x['km'] for x in itens)
        nome = ws.title.strip()
        linhas = [r for r in ws.iter_rows(min_row=2) if placa_limpa(r[col['PLACA']].value)]
        marcas = collections.Counter(str(r[col['MARCA']].value).strip() for r in linhas if 'MARCA' in col and r[col['MARCA']].value)
        modelos = sorted({str(r[col['MODELO']].value).strip() for r in linhas if 'MODELO' in col and r[col['MODELO']].value})
        plano = {'id': len(planos) + 1, 'nome': nome, 'marca': marcas.most_common(1)[0][0] if marcas else None,
                 'modelos': ', '.join(modelos), 'aviso_km': AVISO_ABA.get(nome, AVISO_PADRAO), 'itens': itens}
        planos.append(plano)
        for r in linhas:
            placa = placa_limpa(r[col['PLACA']].value)
            if placa in veiculos:
                avisos.append('%s: placa %s repetida (fica a da aba %s)' % (ws.title, placa, veiculos[placa]['aba']))
                continue
            v = {'placa': placa, 'plano_id': plano['id'], 'aba': nome, 'ativo': 1, 'observacao': None,
                 'marca': str(r[col['MARCA']].value).strip() if 'MARCA' in col and r[col['MARCA']].value else None,
                 'modelo': str(r[col['MODELO']].value).strip() if 'MODELO' in col and r[col['MODELO']].value else None,
                 'unidade': str(r[col['UNIDADE']].value).strip() if 'UNIDADE' in col and r[col['UNIDADE']].value else None}
            veiculos[placa] = v
            # volta do plano e deslocamento da placa pelos números da linha
            ns, deslocs = [], []
            for it in itens:
                c = r[it['col']]
                if isinstance(c.value, (int, float)) and c.value > 0:
                    n = 0 if it['so_primeira'] else max(0, round((c.value - it['km']) / ciclo))
                    ns.append(n)
                    if cor_fundo(c) != VERDE:
                        deslocs.append(int(c.value) - (n * ciclo + it['km']))
            n_linha = collections.Counter(ns).most_common(1)[0][0] if ns else 0
            desloc = collections.Counter(deslocs).most_common(1)[0][0] if deslocs else 0
            for it in itens:
                c = r[it['col']]
                val, fundo, obs = c.value, cor_fundo(c), comentario(c)
                texto = val.strip() if isinstance(val, str) else None
                num = int(val) if isinstance(val, (int, float)) and val > 0 else None
                if texto and texto.upper() == 'VENDA':
                    v['ativo'] = 0
                    v['observacao'] = 'VENDA (planilha de preventivas)'
                    continue
                if texto and texto.upper() != 'PERDIDA':
                    obs = (obs + ' · ' if obs else '') + texto
                if fundo == VERDE and num:
                    estado = 'realizada'
                elif fundo == VERMELHO or (texto and texto.upper() == 'PERDIDA'):
                    estado = 'perdida'
                elif fonte_laranja(c) and num:
                    estado = 'enviada'
                elif num or obs:
                    estado = 'prevista'
                else:
                    continue
                n = 0 if it['so_primeira'] else (max(0, round((num - it['km']) / ciclo)) if num else n_linha)
                canon = n * ciclo + it['km']
                previsto = num if (num and estado in ('prevista', 'enviada', 'perdida')) else canon + desloc
                revisoes.append({'placa': placa, 'item_id': it['id'], 'ciclo': n, 'km_previsto': previsto, 'estado': estado,
                                 'km_realizado': num if estado == 'realizada' else None, 'observacao': obs})
    # mesma revisão duas vezes (km digitado na volta errada): fica a primeira
    vistos, unicas = set(), []
    for rv in revisoes:
        k = (rv['placa'], rv['item_id'], rv['ciclo'])
        if k in vistos:
            avisos.append('%s: revisão repetida no item %d volta %d' % k)
            continue
        vistos.add(k)
        unicas.append(rv)
    return planos, list(veiculos.values()), unicas, avisos


def km_inicio_sem_historico(veiculos, revisoes, km_atual):
    com = {r['placa'] for r in revisoes}
    for v in veiculos:
        v['km_inicio'] = int(km_atual.get(v['placa']) or 0) if v['placa'] not in com else 0
    return [v['placa'] for v in veiculos if v['placa'] not in com]


def gerar_sql(planos, veiculos, revisoes):
    por = "'Importação da planilha de preventivas'"
    out = ['DELETE FROM manut_eventos;', 'DELETE FROM manut_revisoes;', 'DELETE FROM manut_veiculos;', 'DELETE FROM manut_plano_itens;',
           'DELETE FROM manut_planos;']
    for p in planos:
        out.append('INSERT INTO manut_planos (id, nome, marca, modelos, aviso_km, atualizado_por) VALUES (%d, %s, %s, %s, %d, %s);' % (
            p['id'], sql(p['nome']), sql(p['marca']), sql(p['modelos']), p['aviso_km'], por))
        for it in p['itens']:
            out.append('INSERT INTO manut_plano_itens (id, plano_id, seq, km, so_primeira) VALUES (%d, %d, %s, %d, %d);' % (
                it['id'], p['id'], sql(it['seq']), it['km'], 1 if it['so_primeira'] else 0))
    for v in veiculos:
        out.append('INSERT INTO manut_veiculos (placa, plano_id, marca, modelo, unidade, km_inicio, ativo, observacao, atualizado_por) VALUES (%s, %d, %s, %s, %s, %d, %d, %s, %s);' % (
            sql(v['placa']), v['plano_id'], sql(v['marca']), sql(v['modelo']), sql(v['unidade']), v.get('km_inicio') or 0, v['ativo'], sql(v['observacao']), por))
    for r in revisoes:
        out.append('INSERT INTO manut_revisoes (placa, item_id, ciclo, km_previsto, estado, km_realizado, observacao, atualizado_por) VALUES (%s, %d, %d, %d, %s, %s, %s, %s);' % (
            sql(r['placa']), r['item_id'], r['ciclo'], r['km_previsto'], sql(r['estado']), sql(r['km_realizado']), sql(r['observacao']), por))
    out.append("INSERT INTO manut_eventos (por, acao, dados) VALUES ('Importação da planilha de preventivas', 'importacao', %s);" % sql(json.dumps(
        {'planos': len(planos), 'placas': len(veiculos), 'revisoes': len(revisoes)})))
    return '\n'.join(out) + '\n'


if __name__ == '__main__':
    planos, veiculos, revisoes, avisos = ler(sys.argv[1])
    km_atual = json.load(open(sys.argv[3], encoding='utf-8')) if len(sys.argv) > 3 else {}
    sem = km_inicio_sem_historico(veiculos, revisoes, km_atual)
    print('placas sem revisão na planilha (começam no km atual):', len(sem), ', '.join('%s=%s' % (p, km_atual.get(p, '?')) for p in sem))
    open(sys.argv[2], 'w', encoding='utf-8').write(gerar_sql(planos, veiculos, revisoes))
    est = collections.Counter(r['estado'] for r in revisoes)
    print('planos:', len(planos), '| placas:', len(veiculos), '(fora do controle: %d)' % sum(1 for v in veiculos if not v['ativo']),
          '| revisões:', len(revisoes), dict(est), '| com observação:', sum(1 for r in revisoes if r['observacao']))
    for a in avisos:
        print('aviso:', a)
