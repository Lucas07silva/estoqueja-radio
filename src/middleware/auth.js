/**
 * Exige que exista um usuário na sessão atual.
 * Retorna 401 quando não há login; chama next() quando a sessão é válida.
 * Middleware foi escolhido para centralizar a regra e evitar repetir a mesma
 * verificação em todos os endpoints protegidos.
 */

function requireAuth(req, res, next) {
  if (!req.session || !req.session.user) {
    return res.status(401).json({ error: "Faça login para continuar." });
  }
  next();
}

/**
 * Cria um middleware que autoriza apenas os perfis informados.
 * A função recebe uma lista variável de papéis (admin, operador, consulta).
 * A checagem acontece no servidor: esconder botões na interface não seria
 * suficiente, pois qualquer pessoa poderia tentar chamar a API diretamente.
 */

function requireRole(...roles) {
  return (req, res, next) => {
    if (!req.session?.user) return res.status(401).json({ error: "Faça login para continuar." });
    if (!roles.includes(req.session.user.role)) {
      return res.status(403).json({ error: "Você não tem permissão para esta operação." });
    }
    next();
  };
}

// Exporta os dois middlewares para que os roteadores definam a proteção adequada.

module.exports = { requireAuth, requireRole };
