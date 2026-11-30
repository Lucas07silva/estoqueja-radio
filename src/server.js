// Carrega as variáveis do arquivo .env antes de importar módulos que usam o banco.
require("dotenv").config();
// Express foi escolhido por ser um framework HTTP enxuto e conhecido: atende a API REST e também serve os arquivos da interface sem exigir outro servidor.
const express = require("express");
// Cria autenticação baseada em sessão/cookie. Para esta aplicação web no mesmo domínio, isso evita guardar tokens de acesso no JavaScript do navegador.
const session = require("express-session");
// Usa PostgreSQL como armazenamento de sessões; assim o login continua disponível após reinícios e pode ser compartilhado entre instâncias do serviço.
const pgSession = require("connect-pg-simple")(session);
// Helmet adiciona cabeçalhos HTTP de segurança, reduzindo exposição a alguns comportamentos inseguros do navegador.
const helmet = require("helmet");
// path monta caminhos compatíveis com o sistema operacional, sem concatenar barras manualmente.
const path = require("path");
// Reutiliza o pool de conexões centralizado em db.js, em vez de abrir uma conexão nova para cada requisição.
const pool = require("./db");
// Importa o middleware que bloqueia rotas de negócio para visitantes sem sessão autenticada.
const { requireAuth } = require("./middleware/auth");

// Validação antecipada: falhar ao iniciar é mais seguro do que operar com segredo ausente ou fraco e gerar sessões inválidas.

if (!process.env.SESSION_SECRET || process.env.SESSION_SECRET.length < 32) {
  throw new Error("SESSION_SECRET ausente ou muito curta. Configure uma chave aleatória com pelo menos 32 caracteres no .env.");
}

// Instancia o servidor Express. Todas as rotas, middlewares e arquivos estáticos serão registrados nesta aplicação.
const app = express();
const port = Number(process.env.PORT) || 3000;

// Render termina o HTTPS no proxy e encaminha a requisição para este processo.
// Confiar no primeiro proxy permite que express-session reconheça HTTPS e envie
// cookies Secure quando COOKIE_SECURE=true no ambiente de produção.
app.set("trust proxy", 1);

// Segurança básica dos cabeçalhos HTTP. A política CSP fica desativada neste MVP porque
// a interface usa estilos e scripts locais com algumas dependências externas do Google Fonts.
app.disable("x-powered-by");
app.use(helmet({ contentSecurityPolicy: false }));

// A API recebe e valida JSON; os limites evitam corpos de requisição excessivamente grandes.
app.use(express.json({ limit: "100kb" }));
app.use(express.urlencoded({ extended: false, limit: "20kb" }));

// Sessões persistidas no próprio PostgreSQL, compartilhadas entre as instâncias da API.
// Middleware de sessão: deve vir antes das rotas protegidas, pois é ele que lê o cookie e disponibiliza req.session.

app.use(session({
  name: "estoque.sid",
  store: new pgSession({ pool, tableName: "user_sessions", createTableIfMissing: true }),
  secret: process.env.SESSION_SECRET,
  resave: false,
  saveUninitialized: false,
  rolling: true,
  cookie: {
    httpOnly: true,
    sameSite: "lax",
    secure: String(process.env.COOKIE_SECURE).toLowerCase() === "true",
    maxAge: 8 * 60 * 60 * 1000
  }
}));

// Rotas públicas de autenticação; as demais rotas de negócio exigem sessão válida.
// Login, logout e consulta da sessão ficam públicos no roteamento; cada endpoint aplica a própria proteção quando necessário.

app.use("/api/auth", require("./routes/auth"));
// Endpoint público de saúde usado pelo Render: testa o processo e uma consulta simples ao PostgreSQL sem revelar credenciais.

app.get("/api/health", async (req, res) => {
  try {
    await pool.query("SELECT 1");
    res.json({ status: "ok", database: "connected" });
  } catch {
    res.status(503).json({ status: "error", database: "unavailable" });
  }
});

// Protege as rotas de negócio primeiro com autenticação e depois carrega o roteador específico de cada recurso.

app.use("/api/dashboard", requireAuth, require("./routes/dashboard"));
app.use("/api/categorias", requireAuth, require("./routes/categories"));
app.use("/api/produtos", requireAuth, require("./routes/products"));
app.use("/api/movimentacoes", requireAuth, require("./routes/movements"));

// Responde com JSON para caminhos de API inexistentes, evitando entregar o HTML da interface.
// Fallback exclusivo para /api: retorna JSON 404 em vez de entregar index.html quando a rota da API não existe.

app.use("/api", (req, res) => res.status(404).json({ error: "Rota da API não encontrada." }));

// Arquivos estáticos da interface web.
// Publica CSS, JavaScript e HTML a partir de public/. A interface e a API usam o mesmo domínio, simplificando cookies e CORS.

app.use(express.static(path.join(__dirname, "..", "public")));
app.get("*", (req, res) => res.sendFile(path.join(__dirname, "..", "public", "index.html")));

// Tratamento centralizado: detalhes técnicos ficam no terminal, não são expostos ao navegador.
// Tratamento central de erros Express: registra detalhes no log do servidor, mas devolve uma mensagem genérica ao cliente para não expor stack trace.

app.use((err, req, res, next) => {
  console.error(err);
  if (res.headersSent) return next(err);
  res.status(500).json({ error: "Erro interno do servidor. Consulte os logs da aplicação." });
});

// Escuta na porta fornecida pela hospedagem e em todas as interfaces; 0.0.0.0 permite que Render alcance o processo dentro do container.

app.listen(port, "0.0.0.0", () => {
  console.log(`EstoqueJá disponível na porta ${port}.`);
  console.log(`No computador local: http://localhost:${port}`);
});
