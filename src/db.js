// Carrega configuração local; no Render as mesmas variáveis são fornecidas pelo painel de ambiente.
require("dotenv").config();
// O driver pg conecta diretamente ao PostgreSQL hospedado; usamos SQL relacional para manter chaves estrangeiras e transações.
const { Pool } = require("pg");

// Impede inicialização sem banco configurado: a API não deve aparentar estar pronta sem persistência.

if (!process.env.DATABASE_URL) {
  throw new Error("DATABASE_URL não definida. Configure a URL do PostgreSQL hospedado no arquivo .env.");
}

// A URL fornecida pelo Neon/Supabase deve exigir TLS (normalmente termina com sslmode=require).
// Pool reutiliza conexões, reduzindo o custo de abrir/fechar conexão a cada endpoint. O limite é controlado por DB_POOL_MAX para respeitar cotas do provedor.

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  max: Number(process.env.DB_POOL_MAX) || 10,
  idleTimeoutMillis: 30000,
  connectionTimeoutMillis: 10000,
  application_name: "estoqueja-api"
});

// Erros de conexões ociosas podem ocorrer fora de uma requisição; registrar o evento ajuda a diagnosticar sem derrubar silenciosamente o processo.
 
pool.on("error", (err) => {
  console.error("Erro inesperado no pool PostgreSQL:", err.message);
});

module.exports = pool;
