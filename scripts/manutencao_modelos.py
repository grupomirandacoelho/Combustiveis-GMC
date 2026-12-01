"""Modelo de cada placa da preventiva pelo cadastro do sistema (01/12/2026; usuário: "A coluna "Plano" contém mais de um modelo de carro e
não se refere à aquele carro em especifico, pra ajustar isso vou exportar uma planilha do sistema que contem o modelo de cada placa. O
formato da coluna que contem o modelo e marca é "placa" - "marca"/"modelo"").

Lê uma CÓPIA da exportação (coluna "Nome do Bem": "JQF6681 - M.BENZ/L 1620") e escreve o SQL que grava marca e modelo em manut_veiculos:
    py -I scripts/manutencao_modelos.py <cópia placas.xlsx> <saida.sql>
    npx wrangler d1 execute gestao-combustivel --remote --file <saida.sql>
"""
import re
import sys

import openpyxl


def modelos(arquivo):
    wb = openpyxl.load_workbook(arquivo, read_only=True, data_only=True)
    ws = wb.worksheets[0]
    linhas = list(ws.iter_rows(values_only=True))
    cab = next(i for i, r in enumerate(linhas) if r and 'Nome do Bem' in [str(x).strip() for x in r if x is not None])
    col = [str(x).strip() if x is not None else '' for x in linhas[cab]].index('Nome do Bem')
    out, fora = {}, []
    for r in linhas[cab + 1:]:
        nome = str(r[col] or '').strip()
        m = re.match(r'^([A-Za-z0-9-]+)\s*-\s*(.+)$', nome)
        if not m:
            if nome:
                fora.append(nome)
            continue
        placa = re.sub(r'[^A-Z0-9]', '', m.group(1).upper())
        marca, _, modelo = m.group(2).strip().partition('/')
        out[placa] = (marca.strip() or None, modelo.strip() or None)
    return out, fora


def sql(v):
    return 'NULL' if v is None else "'" + str(v).replace("'", "''") + "'"


if __name__ == '__main__':
    mods, fora = modelos(sys.argv[1])
    linhas = ["UPDATE manut_veiculos SET marca = %s, modelo = %s WHERE placa = %s;" % (sql(ma), sql(mo), sql(p)) for p, (ma, mo) in sorted(mods.items())]
    open(sys.argv[2], 'w', encoding='utf-8').write('\n'.join(linhas) + '\n')
    print('placas na exportação:', len(mods), '| fora do formato "placa - marca/modelo":', len(fora), fora[:5])
