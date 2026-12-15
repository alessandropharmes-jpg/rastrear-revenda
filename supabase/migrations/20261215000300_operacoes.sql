-- =====================================================================
-- Operações: criar lote e bipar
--
-- São o ÚNICO caminho para gravar lotes, potes e movimentos. Rodam como
-- security definer (passam por cima do RLS) e por isso fazem elas mesmas
-- a checagem de perfil, local e status.
-- =====================================================================

-- Texto curto da situação de um pote, para mensagens ao operador.
create or replace function public.descrever_situacao(u public.unidades)
returns text
language sql stable
set search_path = public
as $$
  select case u.status
    when 'em_producao' then 'em produção'
    when 'em_estoque'  then 'em estoque (' || coalesce(la.nome, '?') || ')'
    when 'em_transito' then 'em trânsito para ' || coalesce(ld.nome, '?')
    when 'na_loja'     then 'na loja ' || coalesce(la.nome, '?')
    when 'vendido'     then 'vendido (' || coalesce(la.nome, '?') || ')'
    when 'vencido'     then 'baixado como vencido (' || coalesce(la.nome, '?') || ')'
    when 'descartado'  then 'descartado (' || coalesce(la.nome, '?') || ')'
    when 'devolvido'   then 'devolvido pelo cliente (' || coalesce(la.nome, '?') || ')'
  end
  from (select 1) x
  left join public.locais la on la.id = u.local_atual_id
  left join public.locais ld on ld.id = u.destino_id
$$;

-- ---------------------------------------------------------------------
-- criar_lote: produção cadastra o lote; o sistema gera 1 caixa e N potes.
-- Código do pote: PH-<lote>-<seq com 3+ dígitos>. Código da caixa: CX-<lote>-1.
-- ---------------------------------------------------------------------
create or replace function public.criar_lote(
  p_produto_id  uuid,
  p_numero_lote text,
  p_validade    date,
  p_quantidade  integer,
  p_local_id    uuid default null   -- só admin usa; os demais usam o próprio local
) returns jsonb
language plpgsql security definer
set search_path = public
as $$
declare
  v_perfil   public.perfis := public.meu_perfil();
  v_local    uuid;
  v_num      text := upper(btrim(coalesce(p_numero_lote, '')));
  v_lote_id  uuid;
  v_caixa_id uuid;
  v_pad      integer;
  v_op       uuid := gen_random_uuid();
begin
  if v_perfil.perfil is null or v_perfil.perfil not in ('producao', 'admin') then
    raise exception 'Seu perfil não pode criar lotes.' using errcode = '42501';
  end if;

  v_local := case when v_perfil.perfil = 'admin'
                  then coalesce(p_local_id, v_perfil.local_id)
                  else v_perfil.local_id end;
  if v_local is null then
    -- admin sem local: usa o local de produção, se houver só um.
    select id into v_local from public.locais where tipo = 'producao' and ativo;
    if (select count(*) from public.locais where tipo = 'producao' and ativo) <> 1 then
      v_local := null;
    end if;
  end if;
  if not exists (select 1 from public.locais where id = v_local and tipo = 'producao' and ativo) then
    raise exception 'Local de produção inválido.';
  end if;

  if not exists (select 1 from public.produtos where id = p_produto_id and ativo) then
    raise exception 'Produto inválido ou inativo.';
  end if;
  if v_num !~ '^[A-Z0-9][A-Z0-9._/-]{0,39}$' then
    raise exception 'Número de lote inválido: use letras, números, ponto, hífen, barra (até 40).';
  end if;
  if p_validade is null or p_validade <= current_date then
    raise exception 'A validade precisa ser uma data futura.';
  end if;
  if p_quantidade is null or p_quantidade not between 1 and 5000 then
    raise exception 'Quantidade deve ficar entre 1 e 5000.';
  end if;

  begin
    insert into public.lotes (produto_id, numero_lote, validade, quantidade, local_origem_id, criado_por)
    values (p_produto_id, v_num, p_validade, p_quantidade, v_local, auth.uid())
    returning id into v_lote_id;
  exception when unique_violation then
    raise exception 'O lote % já foi cadastrado.', v_num;
  end;

  insert into public.caixas (lote_id, sequencial, codigo_qr)
  values (v_lote_id, 1, 'CX-' || v_num || '-1')
  returning id into v_caixa_id;

  v_pad := greatest(3, length(p_quantidade::text));

  with novas as (
    insert into public.unidades (lote_id, caixa_id, sequencial, codigo_qr, local_atual_id, status)
    select v_lote_id, v_caixa_id, s, 'PH-' || v_num || '-' || lpad(s::text, v_pad, '0'), v_local, 'em_producao'
    from generate_series(1, p_quantidade) s
    returning id
  )
  insert into public.movimentos (unidade_id, tipo, origem_id, destino_id, usuario_id, operacao_id)
  select id, 'criacao', null, v_local, auth.uid(), v_op from novas;

  return jsonb_build_object(
    'lote_id', v_lote_id,
    'numero_lote', v_num,
    'caixa', 'CX-' || v_num || '-1',
    'quantidade', p_quantidade
  );
end
$$;

-- ---------------------------------------------------------------------
-- bipar: registra uma leitura de QR (pote ou caixa) para uma operação.
--
-- Nunca lança erro para problemas de negócio: devolve
--   { nivel: 'ok' | 'aviso' | 'erro', mensagem, ... }
-- para a tela tocar o bip certo e seguir para a próxima leitura.
--
-- Regras:
--  * Caixa: move só os potes dela que estão no fluxo esperado; o resto é
--    ignorado (e contado). Divergência nunca é aceita por caixa.
--  * Pote avulso fora do fluxo, em ENTRADA no estoque ou RECEBIMENTO na
--    loja: é aceito e marcado como divergência (o físico manda; o painel
--    mostra para conferência).
--  * Status final (vendido, vencido, descartado, devolvido) não volta.
--  * Bipar de novo algo já registrado não duplica movimento.
-- ---------------------------------------------------------------------
create or replace function public.bipar(
  p_codigo     text,
  p_operacao   public.tipo_movimento,
  p_destino_id uuid default null,
  p_motivo     text default null,
  p_local_id   uuid default null   -- só admin usa: "operando como" este local
) returns jsonb
language plpgsql security definer
set search_path = public
as $$
declare
  v_perfil      public.perfis := public.meu_perfil();
  v_local       public.locais;
  v_destino     public.locais;
  v_codigo      text := upper(btrim(coalesce(p_codigo, '')));
  v_motivo      text := nullif(btrim(coalesce(p_motivo, '')), '');
  v_caixa_id    uuid;
  v_eh_caixa    boolean;
  v_op          uuid := gen_random_uuid();
  u             public.unidades;
  v_primeiro    public.unidades;
  v_antes       text;
  v_situacao    text;
  v_novo_status public.status_unidade;
  v_novo_local  uuid;
  v_novo_dest   uuid;
  v_origem      uuid;
  v_final       boolean := p_operacao in ('venda', 'vencido', 'descarte', 'devolucao_cliente');
  v_aplicados   integer := 0;
  v_divergentes integer := 0;
  v_ja_feitos   integer := 0;
  v_ignorados   integer := 0;
  v_produto     text;
  v_lote        text;
  v_validade    date;
  v_nivel       text;
  v_msg         text;
  v_permitidas  public.tipo_movimento[];
begin
  -- 1) Quem é e o que pode -------------------------------------------
  if v_perfil.perfil is null then
    return jsonb_build_object('nivel', 'erro', 'mensagem', 'Usuário sem perfil liberado.');
  end if;

  v_permitidas := case v_perfil.perfil
    when 'estoque' then array['entrada_estoque', 'saida_loja', 'vencido', 'descarte']
    when 'loja'    then array['recebimento_loja', 'devolucao_estoque', 'venda', 'vencido', 'descarte', 'devolucao_cliente']
    when 'admin'   then array['entrada_estoque', 'saida_loja', 'recebimento_loja', 'devolucao_estoque',
                              'venda', 'vencido', 'descarte', 'devolucao_cliente']
    else array[]::text[]
  end::public.tipo_movimento[];

  if p_operacao is null or not (p_operacao = any (v_permitidas)) then
    return jsonb_build_object('nivel', 'erro', 'mensagem', 'Seu perfil não pode registrar esta operação.');
  end if;

  -- 2) Onde está --------------------------------------------------------
  select * into v_local from public.locais
  where ativo and id = case when v_perfil.perfil = 'admin'
                            then coalesce(p_local_id, v_perfil.local_id)
                            else v_perfil.local_id end;
  if not found then
    return jsonb_build_object('nivel', 'erro', 'mensagem', 'Defina o local em que você está operando.');
  end if;

  if (p_operacao in ('entrada_estoque', 'saida_loja') and v_local.tipo <> 'estoque')
     or (p_operacao in ('recebimento_loja', 'devolucao_estoque', 'venda', 'devolucao_cliente') and v_local.tipo <> 'loja')
     or (p_operacao in ('vencido', 'descarte') and v_local.tipo not in ('estoque', 'loja')) then
    return jsonb_build_object('nivel', 'erro', 'mensagem',
      'Esta operação não é feita em ' || v_local.nome || '.');
  end if;

  -- 3) Para onde vai / por quê -------------------------------------------
  if p_operacao in ('saida_loja', 'devolucao_estoque') then
    select * into v_destino from public.locais where id = p_destino_id and ativo;
    if not found
       or (p_operacao = 'saida_loja' and v_destino.tipo <> 'loja')
       or (p_operacao = 'devolucao_estoque' and v_destino.tipo <> 'estoque') then
      return jsonb_build_object('nivel', 'erro', 'mensagem', 'Escolha um destino válido antes de bipar.');
    end if;
  end if;

  if p_operacao in ('descarte', 'devolucao_cliente') and v_motivo is null then
    return jsonb_build_object('nivel', 'erro', 'mensagem', 'Informe o motivo antes de bipar.');
  end if;

  -- 4) O que foi bipado ---------------------------------------------------
  if v_codigo = '' then
    return jsonb_build_object('nivel', 'erro', 'mensagem', 'Código vazio.');
  end if;

  select id into v_caixa_id from public.caixas where codigo_qr = v_codigo;
  v_eh_caixa := found;

  if not v_eh_caixa and not exists (select 1 from public.unidades where codigo_qr = v_codigo) then
    return jsonb_build_object('nivel', 'erro', 'codigo', v_codigo,
      'mensagem', 'Código não cadastrado: ' || v_codigo);
  end if;

  -- 5) Aplica pote a pote --------------------------------------------------
  for u in
    select * from public.unidades
    where (v_eh_caixa and caixa_id = v_caixa_id)
       or (not v_eh_caixa and codigo_qr = v_codigo)
    order by sequencial
    for update
  loop
    if v_primeiro.id is null then v_primeiro := u; end if;
    v_antes := public.descrever_situacao(u);
    v_situacao := 'invalido';

    if u.status not in ('vendido', 'vencido', 'descartado', 'devolvido') then
      case p_operacao
        when 'entrada_estoque' then
          v_novo_status := 'em_estoque'; v_novo_local := v_local.id; v_novo_dest := null;
          if u.status = 'em_estoque' and u.local_atual_id = v_local.id then
            v_situacao := 'ja_feito';
          elsif u.status = 'em_producao' or (u.status = 'em_transito' and u.destino_id = v_local.id) then
            v_situacao := 'normal';
          else
            v_situacao := 'divergente';
          end if;

        when 'recebimento_loja' then
          v_novo_status := 'na_loja'; v_novo_local := v_local.id; v_novo_dest := null;
          if u.status = 'na_loja' and u.local_atual_id = v_local.id then
            v_situacao := 'ja_feito';
          elsif u.status = 'em_transito' and u.destino_id = v_local.id then
            v_situacao := 'normal';
          else
            v_situacao := 'divergente';
          end if;

        when 'saida_loja' then
          v_novo_status := 'em_transito'; v_novo_local := null; v_novo_dest := v_destino.id;
          if u.status = 'em_transito' and u.destino_id = v_destino.id then
            v_situacao := 'ja_feito';
          elsif u.status = 'em_estoque' and u.local_atual_id = v_local.id then
            v_situacao := 'normal';
          end if;

        when 'devolucao_estoque' then
          v_novo_status := 'em_transito'; v_novo_local := null; v_novo_dest := v_destino.id;
          if u.status = 'em_transito' and u.destino_id = v_destino.id then
            v_situacao := 'ja_feito';
          elsif u.status = 'na_loja' and u.local_atual_id = v_local.id then
            v_situacao := 'normal';
          end if;

        else -- saídas finais: venda, vencido, descarte, devolucao_cliente
          v_novo_status := case p_operacao
            when 'venda' then 'vendido'
            when 'vencido' then 'vencido'
            when 'descarte' then 'descartado'
            else 'devolvido' end;
          v_novo_local := v_local.id; v_novo_dest := null;
          if u.local_atual_id = v_local.id
             and u.status = (case v_local.tipo when 'loja' then 'na_loja' else 'em_estoque' end)::public.status_unidade then
            v_situacao := 'normal';
          end if;
      end case;
    end if;

    -- Divergência só por pote avulso.
    if v_situacao = 'divergente' and v_eh_caixa then
      v_situacao := 'invalido';
    end if;

    if v_situacao in ('normal', 'divergente') then
      v_origem := case when u.status = 'em_transito'
                       then (select m.origem_id from public.movimentos m
                             where m.unidade_id = u.id order by m.id desc limit 1)
                       else u.local_atual_id end;

      update public.unidades
         set status = v_novo_status, local_atual_id = v_novo_local,
             destino_id = v_novo_dest, atualizado_em = now()
       where id = u.id;

      insert into public.movimentos
        (unidade_id, tipo, origem_id, destino_id, usuario_id, motivo, divergencia, operacao_id, codigo_bipado)
      values
        (u.id, p_operacao, v_origem,
         case when v_final then null else coalesce(v_novo_dest, v_novo_local) end,
         auth.uid(),
         case when v_situacao = 'divergente'
              then concat_ws(' | ', v_motivo, 'Fora do fluxo: estava ' || v_antes)
              else v_motivo end,
         v_situacao = 'divergente', v_op, v_codigo);

      v_aplicados := v_aplicados + 1;
      if v_situacao = 'divergente' then v_divergentes := v_divergentes + 1; end if;
    elsif v_situacao = 'ja_feito' then
      v_ja_feitos := v_ja_feitos + 1;
    else
      v_ignorados := v_ignorados + 1;
    end if;
  end loop;

  -- 6) Resposta para a tela ---------------------------------------------------
  select p.nome, l.numero_lote, l.validade into v_produto, v_lote, v_validade
  from public.lotes l join public.produtos p on p.id = l.produto_id
  where l.id = v_primeiro.lote_id;

  if v_aplicados > 0 then
    v_nivel := case when v_divergentes > 0 then 'aviso' else 'ok' end;
    if v_eh_caixa then
      v_msg := 'Caixa: ' || v_aplicados || ' pote(s) registrados';
      if v_ja_feitos + v_ignorados > 0 then
        v_msg := v_msg || ' (' || v_ja_feitos || ' já estavam, ' || v_ignorados || ' fora do fluxo ficaram de fora)';
      end if;
    elsif v_divergentes > 0 then
      v_msg := 'Registrado COM DIVERGÊNCIA: estava ' || v_antes;
    else
      v_msg := 'Registrado';
    end if;
    if v_validade < current_date and p_operacao in ('entrada_estoque', 'saida_loja', 'recebimento_loja') then
      v_nivel := 'aviso';
      v_msg := v_msg || ' — ATENÇÃO: LOTE VENCIDO';
    end if;
  elsif v_ja_feitos > 0 and v_ignorados = 0 then
    v_nivel := 'aviso';
    v_msg := 'Já registrado antes' || case when v_eh_caixa then '' else ' (' || v_antes || ')' end;
  else
    v_nivel := 'erro';
    v_msg := case when v_eh_caixa
      then 'Nenhum pote desta caixa está no fluxo para esta operação. Bipe os potes um a um.'
      else 'Não permitido: o pote está ' || v_antes end;
  end if;

  return jsonb_build_object(
    'nivel', v_nivel,
    'mensagem', v_msg,
    'codigo', v_codigo,
    'tipo', case when v_eh_caixa then 'caixa' else 'pote' end,
    'produto', v_produto,
    'lote', v_lote,
    'validade', v_validade,
    'aplicados', v_aplicados,
    'divergentes', v_divergentes,
    'ja_feitos', v_ja_feitos,
    'ignorados', v_ignorados,
    'operacao_id', v_op
  );
end
$$;

-- ---------------------------------------------------------------------
-- Visões para o painel (respeitam o RLS de quem consulta)
-- ---------------------------------------------------------------------

-- Saldo físico por local, produto e lote (só o que está parado num local).
create view public.v_saldo_fisico with (security_invoker = true) as
select u.local_atual_id as local_id, lc.nome as local_nome, lc.tipo as local_tipo,
       p.id as produto_id, p.nome as produto_nome,
       lo.id as lote_id, lo.numero_lote, lo.validade,
       u.status, count(*)::integer as quantidade
from public.unidades u
join public.lotes lo    on lo.id = u.lote_id
join public.produtos p  on p.id = lo.produto_id
join public.locais lc   on lc.id = u.local_atual_id
where u.status in ('em_producao', 'em_estoque', 'na_loja')
group by u.local_atual_id, lc.nome, lc.tipo, p.id, p.nome, lo.id, lo.numero_lote, lo.validade, u.status;

-- Potes em trânsito, com desde quando e se passou de 2 dias.
create view public.v_em_transito with (security_invoker = true) as
select u.id as unidade_id, u.codigo_qr,
       u.destino_id, ld.nome as destino_nome,
       m.origem_id, lo_.nome as origem_nome,
       p.nome as produto_nome, lo.numero_lote, lo.validade,
       m.criado_em as desde,
       m.criado_em < now() - interval '2 days' as atrasado
from public.unidades u
join public.lotes lo   on lo.id = u.lote_id
join public.produtos p on p.id = lo.produto_id
join public.locais ld  on ld.id = u.destino_id
join lateral (
  select mv.origem_id, mv.criado_em from public.movimentos mv
  where mv.unidade_id = u.id order by mv.id desc limit 1
) m on true
left join public.locais lo_ on lo_.id = m.origem_id
where u.status = 'em_transito';

-- ---------------------------------------------------------------------
-- Permissões de execução: só usuário logado.
-- ---------------------------------------------------------------------
revoke execute on function public.criar_lote(uuid, text, date, integer, uuid) from public, anon;
revoke execute on function public.bipar(text, public.tipo_movimento, uuid, text, uuid) from public, anon;
revoke execute on function public.descrever_situacao(public.unidades) from public, anon;
revoke execute on function public.criar_perfil_novo_usuario() from public, anon, authenticated;
grant execute on function public.criar_lote(uuid, text, date, integer, uuid) to authenticated;
grant execute on function public.bipar(text, public.tipo_movimento, uuid, text, uuid) to authenticated;

grant select on public.v_saldo_fisico, public.v_em_transito to authenticated;
revoke all on public.v_saldo_fisico, public.v_em_transito from anon;
