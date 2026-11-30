-- 30/11/2026, pedido do usuário ("não faz sentido baixar toda uma lista para alterar uma informação"), depois de o Supabase bloquear o
-- projeto por cota de tráfego (exceed_egress_quota, 27/11): as listas do Editar abastecimentos (base-copia, ~6 MB) e do Consolidador
-- (consolidacao, ~6 MB) eram baixadas inteiras a cada alteração — e pela rotina da nuvem a cada 5 minutos.
-- Agora cada abastecimento tem um número de alteração (seq) e as exclusões ficam anotadas: o portal guarda a lista inteira uma vez
-- (KV) e, quando ela muda, pede ao banco só a diferença (gestao_dados_gerados_delta): as linhas alteradas ou novas e os ids que saíram.
-- Quem lê junta as duas partes (public/gestao/lib/listas.js juntarDiferenca, no navegador e na nuvem).
--  - base_transacoes.seq: número da última alteração da linha (sequência base_transacoes_seq; gatilho em insert e update);
--  - base_transacoes_excluidas: id e seq das linhas apagadas (gatilho em delete; limpas depois de 30 dias);
--  - listas com col.id (e col.linha no histórico do Consolidador) e "seq" = até que alteração a lista vai;
--  - dados_gerados.seq: o seq de cada lista gerada; a diferença vai até ele (mesma versão que o portal anuncia).

create sequence if not exists public.base_transacoes_seq;
alter table public.base_transacoes add column if not exists seq bigint not null default 0;
create index if not exists idx_base_transacoes_seq on public.base_transacoes (seq);

create table if not exists public.base_transacoes_excluidas (
  id  bigint not null,
  seq bigint not null default nextval('public.base_transacoes_seq'),
  em  timestamptz not null default now()
);
create index if not exists idx_base_transacoes_excluidas_seq on public.base_transacoes_excluidas (seq);
alter table public.base_transacoes_excluidas enable row level security;

create or replace function public.gestao_base_seq() returns trigger language plpgsql as $$
begin
  new.seq := nextval('public.base_transacoes_seq');
  return new;
end $$;
drop trigger if exists base_transacoes_seq on public.base_transacoes;
create trigger base_transacoes_seq before insert or update on public.base_transacoes for each row execute function public.gestao_base_seq();

create or replace function public.gestao_base_excluida() returns trigger language plpgsql as $$
begin
  insert into public.base_transacoes_excluidas (id) values (old.id);
  return old;
end $$;
drop trigger if exists base_transacoes_excluida on public.base_transacoes;
create trigger base_transacoes_excluida after delete on public.base_transacoes for each row execute function public.gestao_base_excluida();
-- a tabela também é lida pelos geradores das listas: avisa a rotina do pg_cron como as outras (20261125235000)
drop trigger if exists painel_mudou on public.base_transacoes_excluidas;
create trigger painel_mudou after insert or update or delete or truncate on public.base_transacoes_excluidas
  for each statement execute function public.gestao_painel_marcar();

alter table public.dados_gerados add column if not exists seq bigint;

-- última alteração (linhas e exclusões)
create or replace function public.gestao_base_seq_atual() returns bigint language sql stable security definer set search_path = public as $$
  select greatest((select coalesce(max(seq), 0) from public.base_transacoes), (select coalesce(max(seq), 0) from public.base_transacoes_excluidas))
$$;

-- assinatura: muda com qualquer alteração (antes só com a quantidade e o sincronizado_em)
create or replace function public.gestao_assinatura_base() returns text language sql stable security definer set search_path = public as $$
  select count(*)::text || '|' || public.gestao_base_seq_atual()::text || '|' || coalesce(max(sincronizado_em)::text, '') from public.base_transacoes
$$;

-- ids que saem numa diferença: apagados, ou alterados e que deixaram de entrar nas listas (sem placa ou sem data)
create or replace function public.gestao_base_excluidos(p_desde bigint, p_ate bigint) returns json language sql stable security definer set search_path = public as $$
  select coalesce(json_agg(id), '[]'::json) from (
    select id from public.base_transacoes_excluidas where seq > p_desde and seq <= p_ate
    union
    select id from public.base_transacoes where seq > p_desde and seq <= p_ate and (nullif(placa, '') is null or data_transacao is null)
  ) x
$$;

-- ---------- lista do Editar abastecimentos: inteira (p_desde null) ou só a diferença ----------
create or replace function public.gestao_lista_base_copia(p_versao text, p_desde bigint, p_ate bigint) returns text
language plpgsql security definer set search_path = public as $$
declare
  -- a página compara com o aplicada_em das correções (D1): hora em que o banco passou a refletir a última alteração, em UTC
  v_gerado text := to_char((select max(sincronizado_em) from public.base_transacoes) at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"');
  corpo text; n integer;
begin
  create temporary table if not exists _b on commit drop as select * from public.base_transacoes where false;
  truncate _b;
  insert into _b select * from public.base_transacoes where nullif(placa, '') is not null and data_transacao is not null
    and seq <= p_ate and (p_desde is null or seq > p_desde);
  select count(*) into n from _b;
  with
    dp as (select coalesce(placa, chr(1)) as kk, max(placa) as v, row_number() over (order by min(linha)) - 1 as k from _b group by coalesce(placa, chr(1))),
    dm as (select coalesce(nome_motorista, chr(1)) as kk, max(nome_motorista) as v, row_number() over (order by min(linha)) - 1 as k from _b group by coalesce(nome_motorista, chr(1))),
    df as (select coalesce(tipo_combustivel, chr(1)) as kk, max(tipo_combustivel) as v, row_number() over (order by min(linha)) - 1 as k from _b group by coalesce(tipo_combustivel, chr(1))),
    dpo as (select coalesce(nome_estabelecimento, chr(1)) as kk, max(nome_estabelecimento) as v, row_number() over (order by min(linha)) - 1 as k from _b group by coalesce(nome_estabelecimento, chr(1))),
    dfo as (select coalesce(forma_de_pagamento, chr(1)) as kk, max(forma_de_pagamento) as v, row_number() over (order by min(linha)) - 1 as k from _b group by coalesce(forma_de_pagamento, chr(1))),
    d1 as (select coalesce(informacao_adicional_1, chr(1)) as kk, max(informacao_adicional_1) as v, row_number() over (order by min(linha)) - 1 as k from _b group by coalesce(informacao_adicional_1, chr(1))),
    d3 as (select coalesce(informacao_adicional_3, chr(1)) as kk, max(informacao_adicional_3) as v, row_number() over (order by min(linha)) - 1 as k from _b group by coalesce(informacao_adicional_3, chr(1))),
    dr as (select coalesce(nome_reduzido, chr(1)) as kk, max(nome_reduzido) as v, row_number() over (order by min(linha)) - 1 as k from _b group by coalesce(nome_reduzido, chr(1))),
    l as (select b.*, dp.k kp, dm.k km_, df.k kf, dpo.k kpo, dfo.k kfo, d1.k k1, d3.k k3, dr.k kr from _b b
      join dp on dp.kk = coalesce(b.placa, chr(1)) join dm on dm.kk = coalesce(b.nome_motorista, chr(1))
      join df on df.kk = coalesce(b.tipo_combustivel, chr(1)) join dpo on dpo.kk = coalesce(b.nome_estabelecimento, chr(1))
      join dfo on dfo.kk = coalesce(b.forma_de_pagamento, chr(1)) join d1 on d1.kk = coalesce(b.informacao_adicional_1, chr(1))
      join d3 on d3.kk = coalesce(b.informacao_adicional_3, chr(1)) join dr on dr.kk = coalesce(b.nome_reduzido, chr(1)))
  select json_build_object('versao', p_versao, 'geradoEm', v_gerado, 'arquivo', 'Base_copia (banco)', 'linhas', n, 'seq', p_ate,
    'desde', p_desde, 'excluidos', case when p_desde is null then null else public.gestao_base_excluidos(p_desde, p_ate) end,
    'dic', json_build_object(
      'placa', coalesce((select json_agg(v order by k) from dp), '[]'), 'mot', coalesce((select json_agg(v order by k) from dm), '[]'),
      'fuel', coalesce((select json_agg(v order by k) from df), '[]'), 'posto', coalesce((select json_agg(v order by k) from dpo), '[]'),
      'forma', coalesce((select json_agg(v order by k) from dfo), '[]'), 'inf1', coalesce((select json_agg(v order by k) from d1), '[]'),
      'inf3', coalesce((select json_agg(v order by k) from d3), '[]'), 'reduzido', coalesce((select json_agg(v order by k) from dr), '[]')),
    'col', (select json_build_object(
      'id', coalesce(json_agg(id order by linha), '[]'),
      'linha', coalesce(json_agg(linha order by linha), '[]'), 'dt', coalesce(json_agg(public.gestao_serial(data_transacao) order by linha), '[]'),
      'placa', coalesce(json_agg(kp order by linha), '[]'), 'mot', coalesce(json_agg(km_ order by linha), '[]'), 'fuel', coalesce(json_agg(kf order by linha), '[]'),
      'litros', coalesce(json_agg(litros order by linha), '[]'), 'vl', coalesce(json_agg(vl_litro order by linha), '[]'),
      'hodo', coalesce(json_agg(hodometro_ou_horimetro order by linha), '[]'),
      'km', coalesce(json_agg(km_rodados_ou_horas_trabalhadas order by linha), '[]'), 'kml', coalesce(json_agg(km_litro_ou_litros_hora order by linha), '[]'),
      'valor', coalesce(json_agg(valor_emissao order by linha), '[]'), 'posto', coalesce(json_agg(kpo order by linha), '[]'),
      'forma', coalesce(json_agg(kfo order by linha), '[]'), 'inf1', coalesce(json_agg(k1 order by linha), '[]'),
      'inf3', coalesce(json_agg(k3 order by linha), '[]'), 'reduzido', coalesce(json_agg(kr order by linha), '[]')) from l)
  )::text into corpo;
  return corpo;
end $$;

create or replace function public.gestao_gerar_base_copia(p_forcar boolean default false) returns text
language plpgsql security definer set search_path = public as $$
declare
  assin text := public.gestao_assinatura_base();
  v_versao text := to_char(now() at time zone 'America/Bahia', 'YYYYMMDDHH24MISS');
  v_ate bigint := public.gestao_base_seq_atual();
  n integer;
begin
  if not p_forcar and (select assinatura from public.dados_gerados where nome = 'base-copia') is not distinct from assin then return null; end if;
  select count(*) into n from public.base_transacoes where nullif(placa, '') is not null and data_transacao is not null and seq <= v_ate;
  insert into public.dados_gerados (nome, assinatura, versao, gerado_em, linhas, dados, seq)
    values ('base-copia', assin, v_versao, now(), n, public.gestao_lista_base_copia(v_versao, null, v_ate), v_ate)
    on conflict (nome) do update set assinatura = excluded.assinatura, versao = excluded.versao, gerado_em = excluded.gerado_em,
      linhas = excluded.linhas, dados = excluded.dados, seq = excluded.seq;
  return v_versao;
end $$;

-- ---------- histórico do Consolidador: inteiro (p_desde null) ou só a diferença ----------
create or replace function public.gestao_lista_consolidacao(p_versao text, p_desde bigint, p_ate bigint) returns text
language plpgsql security definer set search_path = public as $$
declare
  agora timestamp := (now() at time zone 'America/Bahia');
  corpo text; n integer;
begin
  create temporary table if not exists _c2 (id bigint, linha integer, dt float8, placa text, hodo float8, fuel text, forma text, vl float8, posto text,
    mot text, mat json, veic text, pst text) on commit drop;
  truncate _c2;
  insert into _c2
  select b.id, b.linha, public.gestao_serial(b.data_transacao), b.placa, b.hodometro_ou_horimetro, b.tipo_combustivel, b.forma_de_pagamento,
    b.vl_litro, b.nome_estabelecimento, b.nome_motorista, public.gestao_num_texto(b.matricula),
    json_build_array(b.codigo_cliente, b.nome_reduzido, b.tipo_frota, b.modelo_veiculo, b.numero_frota, b.ano_veiculo, b.servico,
      b.informacao_adicional_1, b.informacao_adicional_2, b.informacao_adicional_3, b.informacao_adicional_4, b.informacao_adicional_5,
      b.forma_transacao, b.codigo_liberacao_restricao, b.serie_pos, b.numero_cartao, b.familia_veiculo, b.grupo_restricao,
      b.codigo_emissora, b.responsavel)::text,
    json_build_array(b.codigo_estabelecimento, b.tipo_estabelecimento, b.endereco, b.bairro, b.cidade, b.uf)::text
  from public.base_transacoes b where nullif(b.placa, '') is not null and b.data_transacao is not null
    and b.seq <= p_ate and (p_desde is null or b.seq > p_desde);
  select count(*) into n from _c2;
  with
    dp as (select coalesce(placa, chr(1)) as kk, max(placa) as v, row_number() over (order by min(linha)) - 1 as k from _c2 group by coalesce(placa, chr(1))),
    df as (select coalesce(fuel, chr(1)) as kk, max(fuel) as v, row_number() over (order by min(linha)) - 1 as k from _c2 group by coalesce(fuel, chr(1))),
    dfo as (select coalesce(forma, chr(1)) as kk, max(forma) as v, row_number() over (order by min(linha)) - 1 as k from _c2 group by coalesce(forma, chr(1))),
    dpo as (select coalesce(posto, chr(1)) as kk, max(posto) as v, row_number() over (order by min(linha)) - 1 as k from _c2 group by coalesce(posto, chr(1))),
    dm as (select coalesce(mot, chr(1)) as kk, max(mot) as v, row_number() over (order by min(linha)) - 1 as k from _c2 group by coalesce(mot, chr(1))),
    dma as (select coalesce(mat::text, chr(1)) as kk, max(mat::text) as v, row_number() over (order by min(linha)) - 1 as k from _c2 group by coalesce(mat::text, chr(1))),
    dv as (select coalesce(veic, chr(1)) as kk, max(veic) as v, row_number() over (order by min(linha)) - 1 as k from _c2 group by coalesce(veic, chr(1))),
    dps as (select coalesce(pst, chr(1)) as kk, max(pst) as v, row_number() over (order by min(linha)) - 1 as k from _c2 group by coalesce(pst, chr(1))),
    l as (select c.*, dp.k kp, df.k kf, dfo.k kfo, dpo.k kpo, dm.k km_, dma.k kma, dv.k kv, dps.k kps from _c2 c
      join dp on dp.kk = coalesce(c.placa, chr(1)) join df on df.kk = coalesce(c.fuel, chr(1)) join dfo on dfo.kk = coalesce(c.forma, chr(1))
      join dpo on dpo.kk = coalesce(c.posto, chr(1)) join dm on dm.kk = coalesce(c.mot, chr(1)) join dma on dma.kk = coalesce(c.mat::text, chr(1))
      join dv on dv.kk = coalesce(c.veic, chr(1)) join dps on dps.kk = coalesce(c.pst, chr(1)))
  select json_build_object('versao', p_versao, 'geradoEm', to_char(agora, 'YYYY-MM-DD"T"HH24:MI:SS'),
    'fontes', json_build_array(json_build_object('arquivo', 'banco (base_transacoes)', 'linhas', n, 'novas', n)),
    'linhas', n, 'datamax', (select max(dt) from _c2), 'seq', p_ate,
    'desde', p_desde, 'excluidos', case when p_desde is null then null else public.gestao_base_excluidos(p_desde, p_ate) end,
    'dic', json_build_object(
      'placa', coalesce((select json_agg(v order by k) from dp), '[]'), 'fuel', coalesce((select json_agg(v order by k) from df), '[]'),
      'forma', coalesce((select json_agg(v order by k) from dfo), '[]'), 'posto', coalesce((select json_agg(v order by k) from dpo), '[]'),
      'mot', coalesce((select json_agg(v order by k) from dm), '[]'), 'mat', coalesce((select json_agg(v::json order by k) from dma), '[]')),
    'veiculos', coalesce((select json_agg(v::json order by k) from dv), '[]'), 'postos', coalesce((select json_agg(v::json order by k) from dps), '[]'),
    'col', (select json_build_object(
      'id', coalesce(json_agg(id order by linha), '[]'), 'linha', coalesce(json_agg(linha order by linha), '[]'),
      'dt', coalesce(json_agg(dt order by linha), '[]'), 'placa', coalesce(json_agg(kp order by linha), '[]'), 'hodo', coalesce(json_agg(hodo order by linha), '[]'),
      'fuel', coalesce(json_agg(kf order by linha), '[]'), 'forma', coalesce(json_agg(kfo order by linha), '[]'), 'vl', coalesce(json_agg(vl order by linha), '[]'),
      'posto', coalesce(json_agg(kpo order by linha), '[]'), 'mot', coalesce(json_agg(km_ order by linha), '[]'),
      'mat', coalesce(json_agg(kma order by linha), '[]'), 'v', coalesce(json_agg(kv order by linha), '[]'), 'p', coalesce(json_agg(kps order by linha), '[]')) from l)
  )::text into corpo;
  return corpo;
end $$;

create or replace function public.gestao_gerar_consolidacao(p_forcar boolean default false) returns text
language plpgsql security definer set search_path = public as $$
declare
  assin text := public.gestao_assinatura_base();
  v_versao text := to_char(now() at time zone 'America/Bahia', 'YYYYMMDDHH24MISS');
  v_ate bigint := public.gestao_base_seq_atual();
  n integer;
begin
  if not p_forcar and (select assinatura from public.dados_gerados where nome = 'consolidacao') is not distinct from assin then return null; end if;
  select count(*) into n from public.base_transacoes where nullif(placa, '') is not null and data_transacao is not null and seq <= v_ate;
  insert into public.dados_gerados (nome, assinatura, versao, gerado_em, linhas, dados, seq)
    values ('consolidacao', assin, v_versao, now(), n, public.gestao_lista_consolidacao(v_versao, null, v_ate), v_ate)
    on conflict (nome) do update set assinatura = excluded.assinatura, versao = excluded.versao, gerado_em = excluded.gerado_em,
      linhas = excluded.linhas, dados = excluded.dados, seq = excluded.seq;
  -- exclusões antigas não servem mais para diferença nenhuma (o portal refaz a cópia inteira pelo menos uma vez por dia)
  delete from public.base_transacoes_excluidas where em < now() - interval '30 days';
  return v_versao;
end $$;

-- versão (sem baixar a lista): agora com o seq
create or replace function public.gestao_dados_gerados_versao(p_nome text) returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object('versao', versao, 'geradoEm', gerado_em, 'linhas', linhas, 'seq', seq) from public.dados_gerados where nome = p_nome
$$;

-- só a diferença desde p_desde até a versão gerada (com uma folga de 500 alterações: uma alteração gravada fora de ordem não se perde;
-- as linhas repetidas só são aplicadas de novo)
-- (volátil: as funções das listas criam tabelas temporárias)
create or replace function public.gestao_dados_gerados_delta(p_nome text, p_desde bigint) returns json language plpgsql security definer set search_path = public as $$
declare g public.dados_gerados; d bigint := greatest(0, coalesce(p_desde, 0) - 500);
begin
  select * into g from public.dados_gerados where nome = p_nome;
  if g.nome is null or g.seq is null then return null; end if;
  if p_nome = 'base-copia' then return public.gestao_lista_base_copia(g.versao, d, g.seq)::json; end if;
  if p_nome = 'consolidacao' then return public.gestao_lista_consolidacao(g.versao, d, g.seq)::json; end if;
  return null;
end $$;

revoke all on function public.gestao_lista_base_copia(text, bigint, bigint) from public, anon, authenticated;
revoke all on function public.gestao_lista_consolidacao(text, bigint, bigint) from public, anon, authenticated;
revoke all on function public.gestao_base_excluidos(bigint, bigint) from public, anon, authenticated;
revoke all on function public.gestao_base_seq_atual() from public, anon, authenticated;
revoke all on function public.gestao_dados_gerados_versao(text) from public, anon, authenticated;
revoke all on function public.gestao_dados_gerados_delta(text, bigint) from public, anon, authenticated;
grant execute on function public.gestao_dados_gerados_versao(text) to service_role;
grant execute on function public.gestao_dados_gerados_delta(text, bigint) to service_role;
