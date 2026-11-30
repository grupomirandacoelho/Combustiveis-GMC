"""Rotina dos painéis só quando muda (migração 20261125235000, 25/11/2026): todas as tabelas que os geradores dos arquivos leem
precisam somar o contador por gatilho; senão uma mudança nelas só apareceria na conferência diária."""
import glob
import os
import re
import unittest

MIG = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..', 'supabase', 'migrations')
GERADORES = ('gestao_gerar_dados_painel', 'gestao_gerar_base_copia', 'gestao_gerar_consolidacao', 'gestao_assinatura_painel',
             'gestao_assinatura_base')
PROPRIAS = {'public.dados_painel', 'public.dados_gerados', 'public.dados_motoristas',   # onde os geradores gravam
            'public.painel_publicacao'}   # até que dia publicar (26/11/2026): a publicação pede a geração, não precisa de gatilho


def ultima_definicao(sql_por_arquivo, nome):
    corpo = None
    for sql in sql_por_arquivo:
        for m in re.finditer(r'create or replace function public\.' + nome + r'\(.*?\$\$(.*?)\$\$', sql, re.S | re.I):
            corpo = m.group(1)
    return corpo


class GatilhosDoPainel(unittest.TestCase):
    def test_toda_tabela_lida_pelos_geradores_tem_gatilho(self):
        arquivos = sorted(glob.glob(os.path.join(MIG, '*.sql')))
        sqls = [open(a, encoding='utf-8').read() for a in arquivos]
        lidas = set()
        for nome in GERADORES:
            corpo = ultima_definicao(sqls, nome)
            self.assertIsNotNone(corpo, nome)
            lidas |= {t.lower() for t in re.findall(r'(?:from|join)\s+((?:public|gestao)\.[a-z_]+)', corpo, re.I)}
        lidas -= PROPRIAS
        # gatilhos de todas as migrações (30/11/2026: a tabela de exclusões das listas por diferença ganhou o seu na migração dela)
        com_gatilho = {t.lower() for sql in sqls for t in re.findall(r'create trigger painel_mudou .*? on ((?:public|gestao)\.[a-z_]+)', sql, re.I | re.S)}
        self.assertTrue(lidas, 'nenhuma tabela encontrada')
        self.assertEqual(lidas - com_gatilho, set())

    def test_agendamento_chama_so_a_rotina_leve(self):
        gatilho = open(os.path.join(MIG, '20261125235000_painel_so_quando_muda.sql'), encoding='utf-8').read()
        self.assertIn("cron.schedule('gestao-dados-painel', '*/2 * * * *', $cron$select public.gestao_dados_painel_rodar()$cron$)", gatilho)

    def test_publicacao_so_ate_o_dia_publicado(self):
        sql = open(os.path.join(MIG, '20261126110000_painel_publicacao.sql'), encoding='utf-8').read()
        self.assertIn('and (v_ate is null or b.data_transacao::date <= v_ate);', sql)
        self.assertIn("(now() at time zone 'America/Bahia')::date - 1", sql)   # até ontem, no dia da Bahia
        rodar = sql[sql.index('function public.gestao_dados_painel_rodar'):sql.index('function public.gestao_painel_publicar')]
        self.assertNotIn('gestao_gerar_dados_painel(false)', rodar)   # os painéis não se refazem sozinhos


if __name__ == '__main__':
    unittest.main()
