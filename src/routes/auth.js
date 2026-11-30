// Express Router mantém autenticação separada das rotas de produtos e movimentações.
const express = require("express");
// A comparação é feita com o hash salvo; nunca comparamos nem salvamos senha em texto puro.
const bcrypt = require("bcrypt");
const pool = require("../db");
const { requireAuth } = require("../middleware/auth");
const router = express.Router();

// POST /api/auth/login — valida credenciais e cria uma sessão persistida no PostgreSQL.
// O endpoint público é necessário porque o usuário ainda não possui sessão antes de entrar.

router.post("/login", async (req, res, next) => {
  try {
    // Normaliza o login removendo espaços acidentais; a senha não é alterada porque espaços podem fazer parte dela.
    
const username = String(req.body.username || "").trim();
    const password = String(req.body.password || "");
    if (!username || !password) return res.status(400).json({ error: "Informe login e senha." });

    // A consulta usa parâmetro $1 em vez de concatenar texto SQL, prevenindo SQL injection.
    
const result = await pool.query(
      "SELECT id, username, full_name, password_hash, role FROM app_users WHERE username = $1 AND active = TRUE",
      [username]
    );
    const user = result.rows[0];
    // Só compara o hash se o usuário existir; para usuário inexistente, valid permanece false.
    
const valid = user ? await bcrypt.compare(password, user.password_hash) : false;
    if (!valid) return res.status(401).json({ error: "Login ou senha inválidos." });

    // Regenera o identificador após autenticar para reduzir risco de session fixation.
    
req.session.regenerate((err) => {
      if (err) return next(err);
      req.session.user = {
        id: user.id,
        username: user.username,
        fullName: user.full_name,
        role: user.role
      };
      // Aguarda a gravação no session store antes de responder 200; assim o navegador recebe cookie de uma sessão já persistida.
      
req.session.save((saveErr) => {
        if (saveErr) return next(saveErr);
        res.json({ user: req.session.user });
      });
    });
  } catch (err) {
    next(err);
  }
});

// POST /api/auth/logout — encerra a sessão no servidor e remove o cookie do navegador.

router.post("/logout", requireAuth, (req, res, next) => {
  req.session.destroy((err) => {
    if (err) return next(err);
    res.clearCookie("estoque.sid");
    res.json({ ok: true });
  });
});

// GET /api/auth/me — permite que a interface restaure o usuário ao recarregar a página.

router.get("/me", requireAuth, (req, res) => res.json({ user: req.session.user }));

module.exports = router;
