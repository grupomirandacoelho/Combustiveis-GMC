-- 30/11/2026: o portal estourou o limite diário de leituras do D1 (5 milhões de linhas). A lista de correções do Editar
-- abastecimentos (GET /api/base-copia, consultada a cada 10 s enquanto há correção aguardando gravação — e com o Supabase bloqueado
-- elas não saem desse estado) lia a tabela inteira a cada chamada: "estado IN (...) OR criado_em >= ..." não usa índice.
-- As rotas passaram a consultar em duas partes (pendentes pelo índice de estado + últimos 7 dias por este índice).
CREATE INDEX IF NOT EXISTS idx_alteracoes_base_copia_criado ON alteracoes_base_copia (criado_em);
CREATE INDEX IF NOT EXISTS idx_alteracoes_bomba_criado ON alteracoes_bomba (criado_em);
CREATE INDEX IF NOT EXISTS idx_alteracoes_locais_criado ON alteracoes_locais (criado_em);
