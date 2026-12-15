-- =====================================================================
-- Segurança (RLS)
--
-- Estratégia:
--  * Leitura: qualquer usuário autenticado COM perfil liberado lê tudo
--    (a consulta por QR precisa do histórico completo do pote).
--  * Cadastros (produtos, locais, perfis): só admin grava.
--  * Lotes, caixas, unidades e movimentos: NINGUÉM grava direto.
--    As gravações passam pelas funções `criar_lote` e `bipar`
--    (security definer), que conferem perfil, local e status antes de
--    gravar. É ali que "cada perfil só faz as operações dele".
-- =====================================================================

create or replace function public.meu_perfil()
returns public.perfis
language sql stable security definer
set search_path = public
as $$
  select * from public.perfis where id = auth.uid()
$$;

create or replace function public.tem_acesso()
returns boolean
language sql stable security definer
set search_path = public
as $$
  select exists (select 1 from public.perfis where id = auth.uid() and perfil is not null)
$$;

create or replace function public.eh_admin()
returns boolean
language sql stable security definer
set search_path = public
as $$
  select exists (select 1 from public.perfis where id = auth.uid() and perfil = 'admin')
$$;

-- Cria o registro em `perfis` quando alguém é cadastrado no Auth.
-- Nasce sem perfil: um admin define perfil e local depois.
create or replace function public.criar_perfil_novo_usuario()
returns trigger
language plpgsql security definer
set search_path = public
as $$
begin
  insert into public.perfis (id, nome)
  values (new.id, coalesce(new.raw_user_meta_data ->> 'nome', new.email));
  return new;
end
$$;

create trigger ao_criar_usuario
  after insert on auth.users
  for each row execute function public.criar_perfil_novo_usuario();

-- ---------------------------------------------------------------------
alter table public.produtos   enable row level security;
alter table public.locais     enable row level security;
alter table public.perfis     enable row level security;
alter table public.lotes      enable row level security;
alter table public.caixas     enable row level security;
alter table public.unidades   enable row level security;
alter table public.movimentos enable row level security;

-- Leitura
create policy leitura on public.produtos   for select to authenticated using (public.tem_acesso());
create policy leitura on public.locais     for select to authenticated using (public.tem_acesso());
create policy leitura on public.lotes      for select to authenticated using (public.tem_acesso());
create policy leitura on public.caixas     for select to authenticated using (public.tem_acesso());
create policy leitura on public.unidades   for select to authenticated using (public.tem_acesso());
create policy leitura on public.movimentos for select to authenticated using (public.tem_acesso());

-- Cada um lê o próprio perfil (mesmo sem acesso liberado, para o app
-- poder mostrar "aguardando liberação"); admin lê todos.
create policy leitura on public.perfis for select to authenticated
  using (id = auth.uid() or public.eh_admin());

-- Cadastros: só admin
create policy admin_grava on public.produtos for all to authenticated
  using (public.eh_admin()) with check (public.eh_admin());
create policy admin_grava on public.locais for all to authenticated
  using (public.eh_admin()) with check (public.eh_admin());
create policy admin_grava on public.perfis for update to authenticated
  using (public.eh_admin()) with check (public.eh_admin());

-- Nenhuma política de insert/update/delete em lotes, caixas, unidades
-- e movimentos => gravação direta negada para todos os usuários.

-- O usuário anônimo não enxerga nada.
revoke all on all tables in schema public from anon;
