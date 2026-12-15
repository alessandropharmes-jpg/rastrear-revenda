export type TipoLocal = 'producao' | 'estoque' | 'loja'
export type PerfilUsuario = 'producao' | 'estoque' | 'loja' | 'admin'

export type TipoMovimento =
  | 'criacao'
  | 'entrada_estoque'
  | 'saida_loja'
  | 'recebimento_loja'
  | 'devolucao_estoque'
  | 'venda'
  | 'vencido'
  | 'descarte'
  | 'devolucao_cliente'

export interface Local {
  id: string
  nome: string
  tipo: TipoLocal
  ativo: boolean
}

export interface Perfil {
  id: string
  nome: string | null
  perfil: PerfilUsuario | null
  local_id: string | null
}

export interface RespostaBipagem {
  nivel: 'ok' | 'aviso' | 'erro'
  mensagem: string
  codigo?: string
  tipo?: 'caixa' | 'pote'
  produto?: string | null
  lote?: string | null
  validade?: string | null
  aplicados?: number
  divergentes?: number
  ja_feitos?: number
  ignorados?: number
}

export interface Operacao {
  tipo: TipoMovimento
  rotulo: string
  /** tipo de local em que a operação acontece */
  localTipo: TipoLocal[]
  /** tipo de local do destino, quando a operação pede um */
  destino?: TipoLocal
  motivo?: 'obrigatorio' | 'opcional'
  perfis: PerfilUsuario[]
}

// Espelha as regras da função `bipar` no banco (quem manda é o banco).
export const OPERACOES: Operacao[] = [
  { tipo: 'entrada_estoque', rotulo: 'Entrada no estoque', localTipo: ['estoque'], perfis: ['estoque', 'admin'] },
  { tipo: 'saida_loja', rotulo: 'Saída para loja', localTipo: ['estoque'], destino: 'loja', perfis: ['estoque', 'admin'] },
  { tipo: 'recebimento_loja', rotulo: 'Recebimento na loja', localTipo: ['loja'], perfis: ['loja', 'admin'] },
  { tipo: 'venda', rotulo: 'Venda', localTipo: ['loja'], perfis: ['loja', 'admin'] },
  { tipo: 'devolucao_estoque', rotulo: 'Devolver ao estoque', localTipo: ['loja'], destino: 'estoque', perfis: ['loja', 'admin'] },
  { tipo: 'devolucao_cliente', rotulo: 'Devolução de cliente', localTipo: ['loja'], motivo: 'obrigatorio', perfis: ['loja', 'admin'] },
  { tipo: 'vencido', rotulo: 'Vencido', localTipo: ['estoque', 'loja'], motivo: 'opcional', perfis: ['estoque', 'loja', 'admin'] },
  { tipo: 'descarte', rotulo: 'Descarte', localTipo: ['estoque', 'loja'], motivo: 'obrigatorio', perfis: ['estoque', 'loja', 'admin'] },
]
