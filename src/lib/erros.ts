// Traduz as mensagens do Supabase Auth (vêm em inglês) para o operador.
export function traduzirErroAuth(mensagem: string): string {
  const m = mensagem.toLowerCase()
  if (m.includes('invalid login credentials'))
    return 'E-mail ou senha incorretos. Se é seu primeiro acesso (ainda não criou senha), clique em "Primeiro acesso / esqueci minha senha".'
  if (m.includes('email not confirmed')) return 'E-mail ainda não confirmado. Use "Primeiro acesso" para receber o link.'
  if (m.includes('invalid format') || m.includes('unable to validate email'))
    return 'E-mail inválido. Digite o e-mail completo (ex.: nome@empresa.com).'
  if (m.includes('for security purposes') || m.includes('rate limit') || m.includes('too many'))
    return 'Muitas tentativas seguidas. Aguarde um minuto e tente de novo.'
  if (m.includes('should be different')) return 'A nova senha precisa ser diferente da anterior.'
  if (m.includes('password should be') || m.includes('weak password'))
    return 'Senha fraca. Use pelo menos 8 caracteres, misturando letras e números.'
  if (m.includes('session') && (m.includes('missing') || m.includes('expired')))
    return 'O link expirou. Volte ao login e peça um novo em "Primeiro acesso".'
  if (m.includes('failed to fetch') || m.includes('network'))
    return 'Sem conexão com o servidor. Verifique a internet.'
  return mensagem
}

export const emailValido = (email: string) => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email.trim())
