-- 01/12/2026 (usuário: "O ideal seria eu alterar os abastecimentos e depois eles entram no banco de dados, quando eu clico em publicar";
-- decisão: "Tudo espera"): lotes (Consolidador, D-1 das APIs, "Incluir" da Conferência) e correções do Editar abastecimentos ficam
-- guardados aqui com espera = 1 e só vão para o banco quando alguém clica em "Publicar nos dashboards" (lib/aplicar-banco.js).
-- Até lá as linhas dos lotes aparecem no Editar abastecimentos e podem ser editadas ou excluídas quantas vezes for preciso.
-- espera = 0 (padrão): vai para o banco na hora, como antes (bomba interna, recálculo do km, estornos, preço das NFs).
ALTER TABLE consolidador_lotes ADD COLUMN espera INTEGER NOT NULL DEFAULT 0;
ALTER TABLE alteracoes_base_copia ADD COLUMN espera INTEGER NOT NULL DEFAULT 0;

-- pedido de publicação em andamento (uma linha só): grava no banco o que estava esperando até os ids do clique e depois publica
CREATE TABLE IF NOT EXISTS publicacao_pedido (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  pedido_em TEXT NOT NULL,
  por TEXT NOT NULL,
  ate_lote INTEGER NOT NULL,
  ate_alteracao INTEGER NOT NULL
);

-- lotes que já estavam na fila sem ter ido ao banco (Supabase bloqueado desde 27/11) passam a esperar a publicação
UPDATE consolidador_lotes SET espera = 1
  WHERE banco_aplicado_em IS NULL AND estado <> 'erro' AND coalesce(json_extract(resumo, '$.origem'), '') <> 'bomba-interna';
