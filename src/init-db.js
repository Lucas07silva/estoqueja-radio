// Carrega DATABASE_URL para que o script opere no banco escolhido no .env.
require("dotenv").config();
const fs = require("fs");
const path = require("path");
const pool = require("./db");

/**
 * Lê o arquivo SQL de estrutura e executa seu conteúdo no PostgreSQL.
 * fs/path são usados para localizar schema.sql em relação a este script,
 * não em relação ao diretório de onde o comando foi chamado.
 */

async function main() {
  const sql = fs.readFileSync(path.join(__dirname, "schema.sql"), "utf8");
  await pool.query(sql);
  console.log("Estrutura do banco criada/verificada com sucesso.");
}

// Executa a inicialização e sempre encerra o pool; isso evita que o script fique aberto após terminar.

main()
  .catch((err) => {
    console.error("Falha ao criar estrutura:", err.message);
    process.exitCode = 1;
  })
  .finally(() => pool.end());
