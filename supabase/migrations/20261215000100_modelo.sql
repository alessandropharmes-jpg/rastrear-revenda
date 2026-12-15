-- =====================================================================
-- Rastreio Pharmes — modelo de dados
--
-- REGRA CENTRAL: isto NÃO é o estoque oficial (que fica no FormulaCerta).
-- Aqui fica a trilha física: quem moveu o quê, quando e para onde.
-- Toda mudança de status de um pote gera uma linha em `movimentos`,
-- e as mudanças só acontecem pelas funções da migration de funções
-- (o app não grava direto nas tabelas).
-- =====================================================================

create type public.tipo_local as enum ('producao', 'estoque', 'loja');

create type public.status_unidade as enum (
  'em_producao',
  'em_estoque',
  'em_transito',
  'na_loja',
  'vendido',
  'vencido',
  'descartado',
  'devolvido'          -- devolvido pelo cliente: sai de circulação
);

create type public.perfil_usuario as enum ('producao', 'estoque', 'loja', 'admin');

create type public.tipo_movimento as enum (
  'criacao',           -- produção criou o lote / etiquetas
  'entrada_estoque',   -- estoque recebeu (da produção ou devolução de loja)
  'saida_loja',        -- estoque despachou para uma loja (fica em trânsito)
  'recebimento_loja',  -- loja recebeu
  'devolucao_estoque', -- loja devolve ao estoque (fica em trânsito, volta a circular)
  'venda',
  'vencido',
  'descarte',
  'devolucao_cliente'  -- cliente devolveu: encerra o pote
);

-- ---------------------------------------------------------------------
create table public.produtos (
  id          uuid primary key default gen_random_uuid(),
  nome        text not null,
  codigo_erp  text unique,               -- código no FormulaCerta
  ativo       boolean not null default true,
  criado_em   timestamptz not null default now()
);

create table public.locais (
  id     uuid primary key default gen_random_uuid(),
  nome   text not null unique,
  tipo   public.tipo_local not null,
  ativo  boolean not null default true
);

-- Um registro por usuário do Supabase Auth. `perfil` nulo = sem acesso
-- até um admin liberar. producao/estoque/loja ficam presos ao seu local.
create table public.perfis (
  id         uuid primary key references auth.users (id) on delete cascade,
  nome       text,
  perfil     public.perfil_usuario,
  local_id   uuid references public.locais (id),
  criado_em  timestamptz not null default now(),
  constraint perfil_operacional_tem_local
    check (perfil is null or perfil = 'admin' or local_id is not null)
);

create table public.lotes (
  id              uuid primary key default gen_random_uuid(),
  produto_id      uuid not null references public.produtos (id),
  -- Único no sistema todo, porque entra no código do QR (PH-<lote>-<seq>).
  numero_lote     text not null unique
                  check (numero_lote ~ '^[A-Z0-9][A-Z0-9._/-]{0,39}$'),
  validade        date not null,
  quantidade      integer not null check (quantidade between 1 and 5000),
  local_origem_id uuid not null references public.locais (id),
  criado_por      uuid not null references auth.users (id),
  criado_em       timestamptz not null default now()
);

create table public.caixas (
  id          uuid primary key default gen_random_uuid(),
  lote_id     uuid not null references public.lotes (id),
  sequencial  integer not null,
  codigo_qr   text not null unique,      -- CX-<lote>-<n>
  criado_em   timestamptz not null default now(),
  unique (lote_id, sequencial)
);

create table public.unidades (
  id              uuid primary key default gen_random_uuid(),
  lote_id         uuid not null references public.lotes (id),
  caixa_id        uuid references public.caixas (id),
  sequencial      integer not null,
  codigo_qr       text not null unique,  -- PH-<lote>-<seq>
  -- Onde o pote está fisicamente. Nulo enquanto em trânsito.
  -- Em status finais (vendido etc.) guarda o último local, para relatório.
  local_atual_id  uuid references public.locais (id),
  -- Para onde vai, quando em trânsito. Nulo nos demais status.
  destino_id      uuid references public.locais (id),
  status          public.status_unidade not null default 'em_producao',
  atualizado_em   timestamptz not null default now(),
  unique (lote_id, sequencial),
  constraint transito_tem_destino
    check ((status = 'em_transito') = (destino_id is not null))
);

create index unidades_local_status_idx on public.unidades (local_atual_id, status);
create index unidades_caixa_idx        on public.unidades (caixa_id);
create index unidades_transito_idx     on public.unidades (destino_id) where status = 'em_transito';

-- Trilha imutável: sem update/delete para ninguém (ver RLS).
create table public.movimentos (
  id            bigint generated always as identity primary key,
  unidade_id    uuid not null references public.unidades (id),
  tipo          public.tipo_movimento not null,
  origem_id     uuid references public.locais (id),
  destino_id    uuid references public.locais (id),
  usuario_id    uuid not null references auth.users (id),
  criado_em     timestamptz not null default now(),
  motivo        text,
  -- true quando o movimento fugiu do fluxo esperado (ex.: loja recebeu
  -- pote que ia para outra loja). Aparece no painel para conferência.
  divergencia   boolean not null default false,
  -- Agrupa os potes movidos por uma mesma bipada (ex.: a caixa inteira).
  operacao_id   uuid not null,
  codigo_bipado text
);

create index movimentos_unidade_idx  on public.movimentos (unidade_id, id desc);
create index movimentos_criado_idx   on public.movimentos (criado_em desc);
create index movimentos_operacao_idx on public.movimentos (operacao_id);
create index movimentos_div_idx      on public.movimentos (criado_em desc) where divergencia;
