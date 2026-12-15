// Roda as migrations num Postgres embutido (PGlite) com um "auth" falso
// no lugar do Supabase e exercita os fluxos de bipagem e o RLS.
// Uso: npm run test:db
import { PGlite } from '@electric-sql/pglite'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'

import { fileURLToPath } from 'node:url'
const raiz = fileURLToPath(new URL('..', import.meta.url))
const db = new PGlite()

// --- imitação mínima do Supabase -----------------------------------------
await db.exec(`
  create role anon nologin;
  create role authenticated nologin;
  create schema auth;
  create table auth.users (id uuid primary key, email text, raw_user_meta_data jsonb);
  create function auth.uid() returns uuid language sql stable as
    $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
  grant usage on schema auth, public to anon, authenticated;
  grant execute on function auth.uid() to anon, authenticated;
`)

for (const f of readdirSync(join(raiz, 'supabase/migrations')).sort()) {
  await db.exec(readFileSync(join(raiz, 'supabase/migrations', f), 'utf8'))
}
await db.exec(readFileSync(join(raiz, 'supabase/seed.sql'), 'utf8'))
// O Supabase dá estes grants por padrão; aqui reproduzimos.
await db.exec(`grant select, insert, update, delete on all tables in schema public to authenticated;`)

// --- usuários ---------------------------------------------------------------
const ids = {
  admin: '00000000-0000-0000-0000-00000000000a',
  producao: '00000000-0000-0000-0000-000000000001',
  estoque: '00000000-0000-0000-0000-000000000002',
  loja1: '00000000-0000-0000-0000-000000000003',
  loja2: '00000000-0000-0000-0000-000000000004',
  novato: '00000000-0000-0000-0000-000000000005',
}
for (const [nome, id] of Object.entries(ids)) {
  await db.query(`insert into auth.users (id, email) values ($1, $2)`, [id, nome + '@teste'])
}
await db.exec(`
  update perfis set perfil='admin' where id='${ids.admin}';
  update perfis set perfil='producao', local_id=(select id from locais where nome='Produção') where id='${ids.producao}';
  update perfis set perfil='estoque', local_id=(select id from locais where nome='Estoque Central Halfeld') where id='${ids.estoque}';
  update perfis set perfil='loja', local_id=(select id from locais where nome='Loja 1') where id='${ids.loja1}';
  update perfis set perfil='loja', local_id=(select id from locais where nome='Loja 2') where id='${ids.loja2}';
`)
const local = async (n) => (await db.query(`select id from locais where nome=$1`, [n])).rows[0].id
const L1 = await local('Loja 1'), L2 = await local('Loja 2'), EST = await local('Estoque Central Halfeld')
const produto = (await db.query(`select id from produtos order by nome limit 1`)).rows[0].id

// Executa como um usuário (papel authenticated + uid), como o PostgREST faz.
async function como(usuario, sql, params = []) {
  return db.transaction(async (tx) => {
    await tx.query(`select set_config('request.jwt.claim.sub', $1, true)`, [ids[usuario]])
    await tx.exec(`set local role authenticated`)
    return (await tx.query(sql, params)).rows
  })
}
const bipar = async (usuario, codigo, op, destino = null, motivo = null) =>
  (await como(usuario, `select bipar($1, $2::tipo_movimento, $3, $4) r`, [codigo, op, destino, motivo]))[0].r

// --- verificação --------------------------------------------------------------
let falhas = 0
function confere(nome, cond, extra) {
  console.log(`${cond ? 'OK  ' : 'FALHA'} ${nome}${cond ? '' : '  ->  ' + JSON.stringify(extra)}`)
  if (!cond) falhas++
}
async function deveFalhar(nome, fn) {
  try { await fn(); confere(nome, false, 'não deu erro') } catch (e) { confere(nome, true) }
}
const statusDe = async (codigo) =>
  (await db.query(`select status, local_atual_id, destino_id from unidades where codigo_qr=$1`, [codigo])).rows[0]

// 1. Produção cria lote
const amanhaAno = new Date(Date.now() + 365 * 864e5).toISOString().slice(0, 10)
const lote = (await como('producao', `select criar_lote($1, 'l2612a', $2, 5) r`, [produto, amanhaAno]))[0].r
confere('produção cria lote com 5 potes', lote.quantidade === 5 && lote.caixa === 'CX-L2612A-1', lote)
confere('códigos PH-<lote>-<seq>', (await statusDe('PH-L2612A-001'))?.status === 'em_producao')
confere('1 movimento de criação por pote',
  (await db.query(`select count(*)::int n from movimentos where tipo='criacao'`)).rows[0].n === 5)
await deveFalhar('lote repetido é recusado', () => como('producao', `select criar_lote($1, 'L2612A', $2, 5)`, [produto, amanhaAno]))
await deveFalhar('loja não cria lote', () => como('loja1', `select criar_lote($1, 'X1', $2, 5)`, [produto, amanhaAno]))
await deveFalhar('validade no passado é recusada', () => como('producao', `select criar_lote($1, 'X2', '2020-01-01', 5)`, [produto]))

// 2. Gravação direta é bloqueada pelo RLS
await deveFalhar('ninguém insere movimento direto', () =>
  como('admin', `insert into movimentos (unidade_id, tipo, usuario_id, operacao_id)
                 select id, 'venda', '${ids.admin}', gen_random_uuid() from unidades limit 1`))
const upd = await como('estoque', `update unidades set status='vendido' returning id`)
confere('ninguém altera pote direto (0 linhas)', upd.length === 0, upd)
confere('usuário sem perfil não lê nada', (await como('novato', `select * from unidades`)).length === 0)
confere('usuário com perfil lê', (await como('loja1', `select * from unidades`)).length === 5)

// 3. Entrada no estoque pela caixa
let r = await bipar('loja1', 'CX-L2612A-1', 'entrada_estoque')
confere('loja não faz entrada no estoque', r.nivel === 'erro', r)
r = await bipar('estoque', 'cx-l2612a-1', 'entrada_estoque')
confere('estoque bipa caixa: 5 potes entram', r.nivel === 'ok' && r.aplicados === 5, r)
r = await bipar('estoque', 'CX-L2612A-1', 'entrada_estoque')
confere('bipar caixa de novo não duplica', r.nivel === 'aviso' && r.aplicados === 0 && r.ja_feitos === 5, r)

// 4. Saída para loja: pote a pote e caixa
r = await bipar('estoque', 'PH-L2612A-001', 'saida_loja')
confere('saída sem destino é recusada', r.nivel === 'erro', r)
r = await bipar('estoque', 'PH-L2612A-001', 'saida_loja', L2)
confere('pote 001 sai para Loja 2', r.nivel === 'ok' && (await statusDe('PH-L2612A-001')).destino_id === L2, r)
r = await bipar('estoque', 'CX-L2612A-1', 'saida_loja', L1)
confere('caixa sai para Loja 1 com os 4 restantes', r.aplicados === 4 && r.ignorados === 1, r)

// 5. Recebimento na loja
r = await bipar('loja1', 'CX-L2612A-1', 'recebimento_loja')
confere('Loja 1 recebe a caixa: 4 potes', r.nivel === 'ok' && r.aplicados === 4, r)
let transito = await como('loja2', `select * from v_em_transito where destino_id=$1`, [L2])
confere('Loja 2 vê 1 pote em trânsito para ela', transito.length === 1 && !transito[0].atrasado, transito)
r = await bipar('loja1', 'PH-L2612A-001', 'recebimento_loja')
confere('Loja 1 bipa pote que ia para Loja 2: aceita com divergência', r.nivel === 'aviso' && r.divergentes === 1, r)
const div = (await db.query(`select motivo from movimentos where divergencia`)).rows
confere('divergência registrada com a situação anterior', div.length === 1 && div[0].motivo.includes('Loja 2'), div)

// 6. Saídas finais
r = await bipar('loja1', 'PH-L2612A-002', 'venda')
confere('venda', r.nivel === 'ok' && (await statusDe('PH-L2612A-002')).status === 'vendido', r)
r = await bipar('loja1', 'PH-L2612A-002', 'recebimento_loja')
confere('pote vendido não volta', r.nivel === 'erro', r)
r = await bipar('loja1', 'PH-L2612A-003', 'descarte')
confere('descarte sem motivo é recusado', r.nivel === 'erro', r)
r = await bipar('loja1', 'PH-L2612A-003', 'descarte', null, 'Pote quebrado')
confere('descarte com motivo', r.nivel === 'ok', r)
r = await bipar('loja2', 'PH-L2612A-004', 'venda')
confere('Loja 2 não vende pote que está na Loja 1', r.nivel === 'erro', r)
r = await bipar('estoque', 'PH-L2612A-004', 'venda')
confere('estoque não registra venda', r.nivel === 'erro', r)
r = await bipar('loja1', 'PH-L2612A-005', 'devolucao_cliente', null, 'Cliente desistiu')
confere('devolução de cliente encerra o pote', (await statusDe('PH-L2612A-005')).status === 'devolvido', r)

// 7. Devolução ao estoque (volta a circular)
r = await bipar('loja1', 'PH-L2612A-004', 'devolucao_estoque', EST)
confere('Loja 1 devolve pote ao estoque (em trânsito)', r.nivel === 'ok' && (await statusDe('PH-L2612A-004')).status === 'em_transito', r)
r = await bipar('estoque', 'PH-L2612A-004', 'entrada_estoque')
confere('estoque recebe a devolução sem divergência', r.nivel === 'ok' && r.divergentes === 0, r)
r = await bipar('estoque', 'PH-L2612A-004', 'vencido')
confere('estoque baixa como vencido', r.nivel === 'ok', r)

// 8. Painel e histórico
const saldo = await como('admin', `select local_nome, status, quantidade from v_saldo_fisico`)
confere('saldo físico: só o pote 001 na Loja 1', saldo.length === 1 && saldo[0].quantidade === 1, saldo)
const hist = await como('loja1', `select tipo from movimentos m join unidades u on u.id=m.unidade_id where u.codigo_qr='PH-L2612A-004' order by m.id`)
confere('histórico completo do pote 004',
  hist.map((h) => h.tipo).join(',') === 'criacao,entrada_estoque,saida_loja,recebimento_loja,devolucao_estoque,entrada_estoque,vencido', hist)
r = await bipar('estoque', 'PH-NAOEXISTE-1', 'entrada_estoque')
confere('código desconhecido', r.nivel === 'erro', r)

console.log(falhas ? `\n${falhas} FALHA(S)` : '\nTudo certo.')
process.exit(falhas ? 1 : 0)
