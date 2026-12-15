-- =====================================================================
-- Permissões explícitas para a API (PostgREST).
-- Projetos novos do Supabase podem vir sem "grant automático" nas
-- tabelas do schema public. O RLS continua decidindo QUAIS linhas cada
-- um vê/altera; isto aqui só abre a porta para o papel `authenticated`.
-- =====================================================================

grant usage on schema public to authenticated;

-- Leitura de tudo (filtrada pelo RLS).
grant select on public.produtos, public.locais, public.perfis, public.lotes,
                public.caixas, public.unidades, public.movimentos
  to authenticated;

-- Cadastros que o admin edita pela API (o RLS barra os demais).
grant insert, update, delete on public.produtos, public.locais to authenticated;
grant update on public.perfis to authenticated;

-- lotes, caixas, unidades e movimentos: sem insert/update/delete.
-- Só as funções criar_lote e bipar gravam nelas.
revoke insert, update, delete, truncate on public.lotes, public.caixas,
       public.unidades, public.movimentos from authenticated;

-- Funções auxiliares usadas nas políticas.
grant execute on function public.meu_perfil(), public.tem_acesso(), public.eh_admin() to authenticated;
revoke execute on function public.meu_perfil(), public.tem_acesso(), public.eh_admin() from anon;
