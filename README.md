# Rastreio Pharmes

PWA para rastrear, por QR code, os produtos de revenda da produção até as lojas.

**Não é o estoque oficial.** O saldo oficial fica no FormulaCerta. Este app guarda a
trilha física (quem moveu o quê, quando e para onde), para depois comparar com o ERP.

## Estado atual

- [x] Modelo de dados, RLS e funções (`supabase/migrations`)
- [x] Seed do piloto (`supabase/seed.sql`), com nomes provisórios
- [x] Login
- [x] Tela de bipagem (câmera, bip, contador, fila, entrada manual/leitor USB,
      lista do que está em trânsito para a loja)
- [ ] Criar lote + etiquetas em PDF
- [ ] Consulta por QR (histórico do pote)
- [ ] Painel por local

## Como as regras ficam no banco

Ninguém grava direto em `lotes`, `caixas`, `unidades` ou `movimentos` (o RLS não tem
política de escrita para essas tabelas). Tudo passa por duas funções:

| Função | Quem chama | O que faz |
|---|---|---|
| `criar_lote(produto, lote, validade, qtd)` | produção, admin | cria o lote, 1 caixa `CX-<lote>-1` e N potes `PH-<lote>-<seq>` |
| `bipar(codigo, operacao, destino?, motivo?)` | estoque, loja, admin | aplica a operação a um pote ou à caixa inteira e grava os movimentos |

Operações por perfil:

| Operação | Perfil | Pote precisa estar | Vira |
|---|---|---|---|
| entrada_estoque | estoque | em produção, ou em trânsito para este estoque | em_estoque |
| saida_loja | estoque | em estoque aqui | em_transito (com destino) |
| recebimento_loja | loja | em trânsito para esta loja | na_loja |
| devolucao_estoque | loja | na loja | em_transito → estoque (volta a circular) |
| venda | loja | na loja | vendido |
| devolucao_cliente | loja | na loja | devolvido (encerra) — motivo obrigatório |
| vencido | estoque, loja | no seu local | vencido |
| descarte | estoque, loja | no seu local | descartado — motivo obrigatório |

- **Divergência:** na entrada do estoque e no recebimento da loja, um pote **avulso**
  fora do fluxo (ex.: ia para outra loja) é aceito e marcado `divergencia = true`,
  com a situação anterior anotada no motivo. Por caixa, só entram os potes no fluxo.
- Bipar de novo o que já foi registrado não duplica movimento.
- Status final (vendido, vencido, descartado, devolvido) não volta.

## Rodar

```powershell
npm install
copy .env.example .env.local   # preencha URL e chave do Supabase
npm run dev                    # PC: http://localhost:5173
npm run dev:celular            # celular na mesma rede: https://<ip-do-pc>:5173 (aceite o aviso de certificado)
npm run test:db                # testa migrations e fluxos num Postgres embutido
```

## Subir o banco no Supabase

1. Crie o projeto em supabase.com.
2. No SQL Editor, rode, nesta ordem, os 4 arquivos de `supabase/migrations` e depois `supabase/seed.sql`.
3. Crie os usuários em Authentication > Users e libere cada um com os `update` comentados no fim do `seed.sql`.
