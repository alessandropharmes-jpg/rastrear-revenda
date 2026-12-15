-- Dados do piloto. TROQUE os nomes das lojas e dos produtos (e preencha
-- codigo_erp com o código do FormulaCerta) antes de rodar em produção.

insert into public.locais (nome, tipo) values
  ('Produção',                'producao'),
  ('Estoque Central Halfeld', 'estoque'),
  ('Loja 1',                  'loja'),
  ('Loja 2',                  'loja')
on conflict (nome) do nothing;

insert into public.produtos (nome, codigo_erp) values
  ('Produto piloto 1', null),
  ('Produto piloto 2', null),
  ('Produto piloto 3', null);

-- Depois de criar os usuários em Authentication > Users, libere cada um:
--
-- update public.perfis set perfil = 'admin' where id = (select id from auth.users where email = 'voce@exemplo.com');
-- update public.perfis set perfil = 'producao', local_id = (select id from public.locais where nome = 'Produção')
--   where id = (select id from auth.users where email = 'producao@exemplo.com');
-- update public.perfis set perfil = 'estoque', local_id = (select id from public.locais where nome = 'Estoque Central Halfeld')
--   where id = (select id from auth.users where email = 'estoque@exemplo.com');
-- update public.perfis set perfil = 'loja', local_id = (select id from public.locais where nome = 'Loja 1')
--   where id = (select id from auth.users where email = 'loja1@exemplo.com');
