# Manutenção preventiva

Pedido de 01/12/2026: "Oque vamos fazer é jogar esse controle para o portal [...] Com isso tudo vai ser criado uma tabela nova no banco de
dados para essas revisões e vamos acompanhar isso depois em algum dashboard, quero que a manutenção desses carros sejam vinculados a cada um
deles dentro do banco de dados [...] Por enquanto monte só a ideia dessa tabela, visto que o Supabase ainda está bloqueado, quando estiver
tudo ok, mudamos para lá."

Decisões do usuário: "Portal já, banco depois" (as telas já gravam no D1 do portal); aviso padrão de 5.000 km (planos 8.160 e MB 1634:
1.500 km), editável por plano; "A equipe de manutenção" registra; "Sim, importar tudo" (planilha de preventivas).

## Antes: a planilha

`FROTA\Gestão de Manutenção\Preventivas\Controle Preventivas\Acompanhamento Preventiva.xlsx`: uma aba por grupo de modelos, uma linha
por placa e uma coluna por revisão ("SEQ 001 25 MIL", "REV R 20 MIL"). ATUAL = último hodômetro da placa na Base. Cores: fundo verde =
realizada (o número é o km em que foi feita; km vermelho = depois do previsto); fonte laranja = enviada à equipe de manutenção; fundo
vermelho = perdida; fundo amarelo = observação (comentário da célula). Abas ocultas: Carretas (sem km), Planilha1 e "Plano Inspeções"
(itens por SEQ: base para os produtos de cada revisão).

Importação (01/12/2026, `scripts/manutencao_importar.py`, sempre de uma cópia): 12 planos, 172 placas (3 com "VENDA" fora do controle),
553 revisões (379 realizadas, 112 previstas, 44 enviadas, 18 perdidas, 28 com observação). As 19 placas sem nenhuma revisão na planilha
começam no km atual (senão todas as revisões desde o zero apareceriam vencidas).

## Agora: no portal (D1, migração 0041)

| Tabela | O que guarda |
|---|---|
| `manut_planos` | plano por grupo de modelos: nome, marca, modelos, `aviso_km` |
| `manut_plano_itens` | revisões do plano: `seq` (SEQ 001, R, X...), `km` dentro do ciclo, `so_primeira` (SEQ 000), descrição, `produtos` JSON `[{nome, quantidade, unidade}]` |
| `manut_veiculos` | placa no controle: plano, unidade, marca/modelo, `km_inicio`, ativo, observação |
| `manut_revisoes` | revisão de uma placa: item, `ciclo` (volta do plano), `km_previsto` (de cada placa), estado (prevista, enviada, realizada, perdida), km e data da realização, observação |
| `manut_eventos` | histórico de cada mudança (quem, quando, o quê) para os dashboards |

Só ficam guardadas as revisões com situação, km próprio ou observação; as seguintes a tela calcula pelo plano a partir da última guardada,
mantendo o deslocamento da placa (`public/gestao/lib/manutencao.js`). KM atual = leitura mais recente de hodômetro dos abastecimentos.

Telas (grupo "Manutenção" do menu):
- **Acompanhamento de preventivas** (`#/manutencao-preventivas`, permissão `manutencao-preventivas`; registrar: `-editar`): uma linha por
  placa com a próxima revisão, quanto falta e a situação (Passou do KM, Próxima, Enviada à oficina, Em dia, Sem KM); a equipe marca
  enviada, realizada (km e data), perdida, com observação.
- **Planos de preventiva** (`#/manutencao-planos`, permissão `manutencao-planos`; editar: `-editar`): planos, revisões, produtos, aviso e
  as placas de cada plano; em "Revisões" de cada placa, a situação e o km previsto de cada revisão.

KM atual com a virada de 1 milhão: os ajustes do **Controle de Hodômetro** (Operacional; tabela `km_viradas`, migração 0042) entram no
km real de cada placa (`public/gestao/lib/hodometro.js`). Marca e modelo de cada placa vêm da exportação do sistema ("Nome do Bem" =
"placa - marca/modelo", `scripts/manutencao_modelos.py`).

## Depois: no banco (Supabase), quando o bloqueio acabar

Mesmo desenho, no esquema `gestao`, com a placa trocada pelo veículo do cadastro (`gestao.veiculos.id`, que tem a placa única). Ainda NÃO
aplicado. Na migração: criar as tabelas, copiar do D1 (placa -> `gestao.veiculos` pelo `placa`; placa sem cadastro entra no cadastro com
`cadastrado = false`, como nos abastecimentos), trocar `/api/manutencao` para ler e gravar no banco e deixar o D1 como cópia.

```sql
create table gestao.manut_planos (
  id          integer generated always as identity primary key,
  nome        text not null unique,
  marca       text,
  modelos     text,
  aviso_km    integer not null default 5000 check (aviso_km >= 0),
  ativo       boolean not null default true,
  criado_em   timestamptz not null default now(),
  atualizado_em timestamptz, atualizado_por text
);

create table gestao.manut_plano_itens (
  id          integer generated always as identity primary key,
  plano_id    integer not null references gestao.manut_planos(id) on delete cascade,
  seq         text not null,                  -- SEQ 001, R, X...
  km          integer not null check (km > 0),
  so_primeira boolean not null default false, -- SEQ 000 (amaciamento)
  descricao   text,
  unique (plano_id, km)
);

-- produtos de cada revisão (no D1 é um JSON; no banco vira tabela, para somar consumo e custo nos dashboards)
create table gestao.manut_item_produtos (
  id          integer generated always as identity primary key,
  item_id     integer not null references gestao.manut_plano_itens(id) on delete cascade,
  produto     text not null,                  -- depois: referência a um cadastro de produtos/peças
  quantidade  numeric,
  unidade     text
);

create table gestao.manut_veiculos (
  veiculo_id  integer primary key references gestao.veiculos(id),
  plano_id    integer not null references gestao.manut_planos(id),
  km_inicio   integer not null default 0,
  ativo       boolean not null default true,
  observacao  text,
  atualizado_em timestamptz, atualizado_por text
);   -- unidade, marca e modelo vêm de gestao.veiculos

create table gestao.manut_revisoes (
  id            bigint generated always as identity primary key,
  veiculo_id    integer not null references gestao.manut_veiculos(veiculo_id) on delete cascade,
  item_id       integer not null references gestao.manut_plano_itens(id),
  ciclo         integer not null default 0,
  km_previsto   integer not null,
  estado        text not null default 'prevista' check (estado in ('prevista', 'enviada', 'realizada', 'perdida')),
  km_realizado  integer,
  data_realizada date,
  enviada_em    timestamptz,
  observacao    text,
  atualizado_em timestamptz not null default now(), atualizado_por text,
  unique (veiculo_id, item_id, ciclo),
  check (estado <> 'realizada' or km_realizado is not null)
);

create table gestao.manut_eventos (
  id          bigint generated always as identity primary key,
  em          timestamptz not null default now(),
  por         text,
  veiculo_id  integer references gestao.veiculos(id),
  revisao_id  bigint,
  acao        text not null,                   -- enviada, realizada, perdida, reaberta, editada, plano, veiculo...
  dados       jsonb not null default '{}'
);
create index on gestao.manut_eventos (veiculo_id, em);
```

As revisões realizadas que vieram da planilha não têm data (a planilha só tinha o km); por isso o banco não exige a data, só o km.

Dashboards previstos (com `manut_revisoes` + `manut_eventos` + km dos abastecimentos): revisões feitas no prazo x depois do km x perdidas,
por unidade e por plano; tempo entre "enviada à oficina" e "realizada"; consumo de produtos por revisão (quando os produtos estiverem
preenchidos).
