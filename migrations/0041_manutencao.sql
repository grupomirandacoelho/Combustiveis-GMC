-- Manutenção preventiva (01/12/2026; usuário: "Oque vamos fazer é jogar esse controle para o portal, vamos fazer uma tela de configuração
-- [...] Outra tela vai ser de amostragem para acompanhamento dessas manutenções preventivas"). Antes na planilha
-- FROTA\Gestão de Manutenção\Preventivas\Controle Preventivas\Acompanhamento Preventiva.xlsx (uma aba por grupo de modelos).
-- Decisão: "Portal já, banco depois" — fica aqui no D1 enquanto o Supabase está bloqueado; o desenho das tabelas no banco
-- (gestao.manut_*, ligadas a gestao.veiculos) está em docs/MANUTENCAO.md.

-- plano por modelo: a sequência de revisões que se repete (ciclo = maior km dos itens)
CREATE TABLE IF NOT EXISTS manut_planos (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  nome TEXT NOT NULL UNIQUE,                 -- ex.: "28.480 Meteor"
  marca TEXT,
  modelos TEXT,                              -- modelos que usam o plano, como aparecem na planilha (ex.: "28480")
  aviso_km INTEGER NOT NULL DEFAULT 5000,    -- quantos km antes a revisão aparece como "próxima" (8.160 e MB 1634: 1.500)
  ativo INTEGER NOT NULL DEFAULT 1,
  criado_em TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
  atualizado_em TEXT,
  atualizado_por TEXT
);

-- revisões do plano: SEQ 001 aos 25 mil, SEQ 002 aos 50 mil...; so_primeira = só no primeiro ciclo (SEQ 000 aos 5 mil, amaciamento)
-- produtos: [{nome, quantidade, unidade}] usados nessa revisão (a preencher depois)
CREATE TABLE IF NOT EXISTS manut_plano_itens (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  plano_id INTEGER NOT NULL REFERENCES manut_planos(id) ON DELETE CASCADE,
  seq TEXT NOT NULL,                         -- "SEQ 001", "R", "X"...
  km INTEGER NOT NULL CHECK (km > 0),
  so_primeira INTEGER NOT NULL DEFAULT 0,
  descricao TEXT,
  produtos TEXT NOT NULL DEFAULT '[]',
  UNIQUE (plano_id, km)
);

-- placa no controle de preventivas (a placa é a mesma do cadastro de placas / gestao.veiculos)
CREATE TABLE IF NOT EXISTS manut_veiculos (
  placa TEXT PRIMARY KEY,
  plano_id INTEGER NOT NULL REFERENCES manut_planos(id),
  marca TEXT,
  modelo TEXT,
  unidade TEXT,
  km_inicio INTEGER NOT NULL DEFAULT 0,      -- sem revisão registrada, o controle começa neste km
  ativo INTEGER NOT NULL DEFAULT 1,
  observacao TEXT,
  atualizado_em TEXT,
  atualizado_por TEXT
);

-- revisão de uma placa: guardada quando tem situação, km próprio ou observação; as seguintes a tela calcula pelo plano.
-- ciclo = volta do plano (0 = primeira); km_previsto pode ser diferente do plano (cada placa tem o seu)
CREATE TABLE IF NOT EXISTS manut_revisoes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  placa TEXT NOT NULL REFERENCES manut_veiculos(placa) ON DELETE CASCADE,
  item_id INTEGER NOT NULL REFERENCES manut_plano_itens(id),
  ciclo INTEGER NOT NULL DEFAULT 0,
  km_previsto INTEGER NOT NULL,
  estado TEXT NOT NULL DEFAULT 'prevista' CHECK (estado IN ('prevista', 'enviada', 'realizada', 'perdida')),
  km_realizado INTEGER,
  data_realizada TEXT,                       -- AAAA-MM-DD
  enviada_em TEXT,
  observacao TEXT,
  atualizado_em TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
  atualizado_por TEXT,
  UNIQUE (placa, item_id, ciclo)
);
CREATE INDEX IF NOT EXISTS idx_manut_revisoes_item ON manut_revisoes (item_id);

-- histórico de cada mudança (para os dashboards da manutenção depois)
CREATE TABLE IF NOT EXISTS manut_eventos (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  em TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
  por TEXT,
  placa TEXT,
  revisao_id INTEGER,
  acao TEXT NOT NULL,                        -- 'enviada', 'realizada', 'perdida', 'reaberta', 'editada', 'plano', 'veiculo'...
  dados TEXT NOT NULL DEFAULT '{}'
);
CREATE INDEX IF NOT EXISTS idx_manut_eventos_placa ON manut_eventos (placa, em);
