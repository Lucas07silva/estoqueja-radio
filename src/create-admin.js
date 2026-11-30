// Carrega a URL do banco antes de importar o pool PostgreSQL.
require("dotenv").config();
// readline pergunta os dados no terminal sem exigir uma interface web de cadastro inicial.
const readline = require("readline");
// bcrypt calcula hash com custo configurável; a senha em texto puro nunca é armazenada no banco.
const bcrypt = require("bcrypt");
const pool = require("./db");

// Cria a interface de perguntas no terminal. Esse script é executado manualmente e não fica exposto como endpoint público.

const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
// Envolve readline em Promise para permitir usar await e manter a sequência de perguntas legível.

const ask = (q) => new Promise((resolve) => rl.question(q, resolve));

/**
 * Cadastra o primeiro administrador pelo terminal.
 * A validação ocorre antes do INSERT e bcrypt gera o hash da senha.
 * ON CONFLICT DO NOTHING evita sobrescrever silenciosamente uma conta existente.
 */

async function main() {
  const username = (await ask("Login do administrador: ")).trim();
  const fullName = (await ask("Nome completo: ")).trim();
  const password = await ask("Senha (mínimo 10 caracteres): ");
  if (!/^[a-zA-Z0-9._-]{3,60}$/.test(username)) throw new Error("Login inválido. Use 3-60 caracteres: letras, números, ponto, _ ou -.");
  if (!fullName) throw new Error("O nome é obrigatório.");
  if (password.length < 10) throw new Error("A senha precisa ter pelo menos 10 caracteres.");
  const passwordHash = await bcrypt.hash(password, 12);
  await pool.query(
    `INSERT INTO app_users (username, full_name, password_hash, role)
     VALUES ($1, $2, $3, 'admin')
     ON CONFLICT (username) DO NOTHING`,
    [username, fullName, passwordHash]
  );
  console.log("Usuário criado, caso o login ainda não existisse. Se já existia, nenhum dado foi alterado.");
}

// Captura falhas, define código de saída diferente de zero e fecha readline/pool no finally.

main().catch((err) => {
  console.error("Não foi possível criar o usuário:", err.message);
  process.exitCode = 1;
}).finally(() => {
  rl.close();
  pool.end();
});
