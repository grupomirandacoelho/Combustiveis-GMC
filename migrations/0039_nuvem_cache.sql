-- 01/12/2026: estado das rotinas da nuvem (Edge Functions) sai do Supabase (public.nuvem_cache) e vem para o portal.
-- Cada rodada lia o cache inteiro do banco (APIs dos cartões: ~4,7 MB a cada 5 min = ~1,3 GB/dia; Conferência ~6 MB 8x/dia;
-- Conciliação ~9 MB 4x/dia) e o Supabase grátis tem 5 GB/mês de tráfego de saída (projeto bloqueado desde 27/11). Aqui o tráfego
-- do portal é grátis e as leituras são pela chave primária (só as linhas do prefixo).
-- O valor (JSON em texto) vai em partes de até 500 mil caracteres (linha do D1: no máximo 2 MB; 'conciliacao:saida' tem ~2,5 MB).
CREATE TABLE IF NOT EXISTS nuvem_cache (
  nome TEXT NOT NULL,            -- '<rotina>:<chave>', ex.: 'cartoes-api:dia:2026-11-30'
  parte INTEGER NOT NULL DEFAULT 0,
  valor TEXT NOT NULL,           -- pedaço do JSON; o valor inteiro = partes juntas em ordem
  em TEXT NOT NULL,              -- quando foi gravado (UTC, ISO)
  PRIMARY KEY (nome, parte)
);
