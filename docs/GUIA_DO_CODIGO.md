# Guia comentado do código — EstoqueJá

> Este documento acompanha os comentários inseridos nos arquivos-fonte. O objetivo é explicar não só **o que** cada bloco faz, mas também **por que** a solução foi escolhida e quais alternativas foram consideradas. Os comentários não alteram a lógica executada.

## 1. Visão geral da arquitetura

O projeto usa três camadas:

1. **Interface (`public/`)**: HTML define as telas, CSS define o layout e JavaScript usa `fetch()` para conversar com a API e atualizar o DOM.
2. **API (`src/`)**: Node.js + Express recebe requisições, valida entradas, aplica regras de negócio, autentica usuários e executa SQL parametrizado.
3. **Persistência (PostgreSQL)**: armazena usuários, categorias, produtos e movimentações. No deploy, o banco é hospedado no Supabase e a API no Render.

O navegador não recebe a `DATABASE_URL`: somente o backend conhece as credenciais do banco. A interface conversa com o backend pelo mesmo domínio, o que simplifica a sessão por cookie.

### Por que essas tecnologias?

- **Express**: simples de organizar em routers e middlewares; adequado ao tamanho acadêmico do projeto. Um framework mais completo seria possível, mas acrescentaria convenções e dependências sem necessidade para o MVP.
- **PostgreSQL + `pg`**: o domínio tem relações claras (categoria → produto → movimentação), restrições e transações. Um banco relacional protege essas relações com FKs, `UNIQUE`, `CHECK` e transações.
- **`fetch()` nativo**: evita acrescentar Axios só para chamadas HTTP básicas. A função `api()` centraliza o tratamento que seria repetido em cada tela.
- **Sessão com cookie + `connect-pg-simple`**: para uma aplicação web servida no mesmo domínio, a sessão facilita logout e revogação no servidor. Um JWT no `localStorage` exigiria cuidados extras com armazenamento e expiração; não foi necessário para este cenário.
- **`bcrypt`**: a senha é armazenada como hash, não em texto puro. O custo 12 aumenta o trabalho computacional da verificação e dificulta tentativas em massa caso hashes sejam expostos.
- **SQL parametrizado**: valores de entrada são enviados em parâmetros (`$1`, `$2`), não concatenados em strings SQL. Isso reduz o risco de SQL injection.
- **Transações + `SELECT ... FOR UPDATE`**: uma movimentação precisa atualizar o saldo e gravar o histórico como uma unidade. O bloqueio de linha evita que duas requisições simultâneas calculem o saldo sobre o mesmo valor antigo.

## 2. Estrutura de pastas e arquivos

| Caminho | Responsabilidade |
|---|---|
| `src/server.js` | Inicializa Express, segurança, parser, sessão, rotas, arquivos estáticos e listener HTTP. |
| `src/db.js` | Cria e exporta o pool PostgreSQL compartilhado. |
| `src/schema.sql` | Define tabelas, chaves, restrições e índices. |
| `src/init-db.js` | Executa o schema no banco configurado. |
| `src/create-admin.js` | Cria o primeiro administrador pelo terminal. |
| `src/middleware/auth.js` | Protege rotas por autenticação e perfil. |
| `src/routes/auth.js` | Login, logout e usuário da sessão. |
| `src/routes/dashboard.js` | Indicadores, estoque baixo e movimentos recentes. |
| `src/routes/categories.js` | CRUD de categorias. |
| `src/routes/products.js` | CRUD de produtos, filtros e histórico individual. |
| `src/routes/movements.js` | Consulta e gravação de entradas/saídas. |
| `public/index.html` | Estrutura semântica das telas e formulários. |
| `public/styles.css` | Tokens visuais, layout, componentes e media queries. |
| `public/app.js` | Estado da interface, chamadas à API, renderização e eventos. |
| `insomnia/EstoqueJa_Insomnia_Collection.json` | Requisições de teste para importar no Insomnia. |
| `insomnia/README_Insomnia.md` | Orientação para executar a coleção. |
| `.env.example` | Nomes e exemplos das variáveis necessárias, sem credenciais reais. |
| `.gitignore` | Evita versionar `.env`, dependências e arquivos locais. |
| `package.json` | Dependências, scripts npm e versão mínima do Node. |

## 3. Backend explicado

### `src/server.js`

- `dotenv.config()`: carrega variáveis do `.env` no desenvolvimento. No Render, os valores vêm do painel Environment.
- `express()`: cria a aplicação HTTP.
- `express-session`: gerencia sessão por cookie. `httpOnly` impede acesso ao cookie pelo JavaScript do navegador; `sameSite: lax` reduz envio em contextos cross-site; `secure` é ativado em produção HTTPS.
- `connect-pg-simple`: persiste sessões no PostgreSQL, em vez do MemoryStore padrão, que não é adequado a produção/reinícios.
- `app.set("trust proxy", 1)`: necessário no Render, que termina HTTPS em um proxy e encaminha a requisição ao Node. Permite que Express reconheça o protocolo original e emita cookie Secure.
- `helmet`: aplica cabeçalhos de segurança. A CSP está desabilitada nesta versão do MVP porque a interface usa fontes externas e ainda não foi definida uma política CSP específica; para produção maior, deve-se configurar uma CSP explícita.
- `express.json` e `express.urlencoded`: convertem corpos recebidos para `req.body` com limites para evitar payloads excessivos.
- Ordem dos middlewares: sessão vem antes das rotas protegidas, para que `req.session` exista; depois vêm rotas API, fallback API, arquivos estáticos, fallback da interface e tratamento de erros.
- `/api/health`: faz `SELECT 1`, útil para health check; não revela URL, senha ou stack trace.
- `app.listen(..., "0.0.0.0")`: atende conexões externas ao processo/container, exigência prática do Render.

### `src/db.js`

- `Pool`: mantém um conjunto de conexões para reutilização. Abrir conexão manualmente em toda requisição teria maior custo e complexidade.
- `DATABASE_URL`: centraliza host, usuário, senha, database e parâmetros TLS em variável de ambiente.
- `max`: limita o número de conexões simultâneas; importante em planos gratuitos/limitados do PostgreSQL.
- `idleTimeoutMillis` e `connectionTimeoutMillis`: controlam conexões ociosas e tempo máximo de espera por conexão.
- Evento `pool.on("error")`: registra falhas de clientes ociosos.

### `src/middleware/auth.js`

- `requireAuth(req, res, next)`: verifica se a sessão possui `user`. Sem sessão responde 401; com sessão chama `next()`.
- `requireRole(...roles)`: fábrica de middleware. Recebe papéis permitidos e responde 403 se o usuário autenticado não tiver permissão.
- Por que middleware: centraliza a regra e evita que cada endpoint implemente autenticação de modo diferente. A restrição no frontend é apenas visual; a proteção real permanece na API.

### `src/routes/auth.js`

- `POST /login`: valida presença do login/senha, consulta somente usuário ativo com SQL parametrizado, compara a senha com `bcrypt.compare`, regenera ID de sessão contra session fixation e aguarda `req.session.save()` antes de responder 200.
- `POST /logout`: exige sessão, destrói o registro no session store, limpa o cookie e responde `{ ok: true }`.
- `GET /me`: retorna somente os dados públicos do usuário guardados na sessão. Não devolve hash da senha.
- Por que bcrypt e sessão: não armazena credenciais em claro e o estado de autenticação é revogável pelo servidor.

### `src/routes/dashboard.js`

- `GET /`: usa `Promise.all()` porque resumo, produtos baixos e movimentos recentes não dependem uns dos outros. As consultas executam em paralelo; se alguma falha, o `catch` encaminha o erro ao handler central.
- `COUNT(*) FILTER (...)`: conta grupos diferentes sem fazer várias idas ao banco.
- `LEFT JOIN` no histórico de usuário: mantém a movimentação mesmo se o usuário relacionado não estiver mais disponível.

### `src/routes/categories.js`

- `GET /`: lista categoria e `COUNT(i.id)`; `LEFT JOIN` mantém categorias sem produto.
- `GET /:id`: converte e valida o ID, retorna 400 para formato inválido e 404 se não existir.
- `POST /`: valida nome e cria com `INSERT ... RETURNING`; 201 indica recurso criado.
- `PUT /:id`: atualiza nome/descrição e `updated_at`; 404 quando ID não existe.
- `DELETE /:id`: somente admin. A FK impede apagar categoria referenciada; o código PostgreSQL `23503` vira 409 Conflict.
- `23505` vira 409 para nome duplicado protegido por `UNIQUE`.

### `src/routes/products.js`

Funções auxiliares:

- `asText(value, max)`: limita e normaliza texto; distingue `undefined` (campo omitido) de `null` (campo explicitamente vazio), o que é útil ao atualizar parcialmente.
- `asMoney(value)`: aceita somente número finito não negativo.
- `asInteger(value)`: aceita somente inteiro não negativo, compatível com o modelo de quantidade adotado.
- `normalizeProduct(row)`: cria aliases em português (`nome`, `categoria`, `preco` etc.) sem modificar o objeto original retornado pelo banco.
- `resolveCategoryId(client, body)`: aceita ID existente ou nome de categoria. Usa o mesmo client da transação para categoria e produto serem confirmados/rollback em conjunto.

Rotas:

- `GET /`: filtros por texto, estoque baixo, categoria e tipo. `URL` usa parâmetros validados e SQL parametrizado. `ILIKE` permite busca sem diferenciar maiúsculas/minúsculas.
- `GET /:id`: consulta apenas produto ativo; diferencia 400 e 404.
- `POST /`: valida campos, inicia transação, resolve categoria, cria produto, registra saldo inicial como entrada e confirma com COMMIT. Se ocorrer erro, ROLLBACK desfaz o conjunto.
- `PUT /:id`: bloqueia produto com `FOR UPDATE`, mantém os campos omitidos, atualiza os enviados e cria movimentação de ajuste quando quantidade muda. Essa decisão preserva rastreabilidade: editar o saldo não apaga o histórico.
- `DELETE /:id`: somente admin. Se houver movimento referenciando produto, FK impede exclusão e a API retorna 409 para não destruir auditoria.
- `GET /:id/movimentacoes`: verifica produto e retorna seus movimentos em ordem decrescente de data.

### `src/routes/movements.js`

- `GET /`: consulta histórico geral; aceita filtros por `produto` e `tipo`, valida ambos e limita retorno a 500 registros.
- `POST /`: aceita apenas entrada/saída, valida produto, quantidade, motivo e data. Reserva conexão dedicada (`pool.connect`), inicia transação, bloqueia produto com `FOR UPDATE`, calcula saldo, recusa saída negativa, atualiza item, insere histórico e faz COMMIT.
- `ROLLBACK`: desfaz qualquer atualização se ocorrer erro; `finally` libera a conexão com `release()` mesmo quando há retorno antecipado.
- Equipamentos permanentes só movimentam uma unidade por vez; ao sair, ficam `em_uso` e recebem responsável; ao entrar, ficam `disponivel`.

### `src/init-db.js`

- `fs.readFileSync` lê `schema.sql` com caminho baseado em `__dirname`, não no terminal atual.
- `pool.query(sql)` executa estrutura e índices.
- `.catch()` sinaliza falha com exit code 1; `.finally()` fecha o pool.

### `src/create-admin.js`

- `readline` coleta credenciais no terminal porque esse processo é de bootstrap, não uma rota pública.
- `ask()` converte callback em Promise e permite `await`.
- `main()` valida formato do login, nome e tamanho mínimo de senha; `bcrypt.hash(password, 12)` calcula hash; `ON CONFLICT DO NOTHING` evita sobrescrever um administrador existente.
- `finally` fecha interface de terminal e pool mesmo após erro.

## 4. Frontend JavaScript — `public/app.js`

### Estado e utilitários

- `$`: atalho de `document.querySelector`, escolhido para reduzir repetição ao selecionar um elemento.
- `state`: mantém usuário, produtos, categorias, página atual e IDs em edição em memória.
- `labels`: converte códigos de perfil em nomes amigáveis.
- `api(url, options)`: wrapper de `fetch`. Usa `credentials: "same-origin"` para o navegador enviar cookie de sessão; define Content-Type quando há body; converte JSON; trata 204; em 401 fora do login volta para a tela de autenticação.
- `toast(message, error)`: reaproveita uma única área de aviso e substitui timer anterior.
- `esc(value)`: escapa &, <, >, aspas e apóstrofo antes de inserir textos em `innerHTML`; ajuda a impedir que texto do banco seja interpretado como HTML executável.
- `date(value)`: formata data/hora no padrão pt-BR.

### Controle de telas

- `showLogin()`: limpa usuário da memória, oculta sistema e exibe login.
- `showApp(user)`: guarda usuário, preenche nome/perfil/saudação, restaura botões e esconde ações para perfil `consulta`.
- `goPage(page)`: esconde todas as `.page`, mostra a página escolhida, altera item ativo da navegação e carrega o recurso quando necessário.

### Renderizadores e carregamento

- `stockBadge(item)`: compara quantidade com mínimo e devolve selo de atenção/normal.
- `typeBadge(type)`: diferencia consumível e equipamento.
- `movementBadge(type)`: apresenta entrada/saída/ajuste visualmente.
- `loadDashboard()`: consome `/api/dashboard` e atualiza indicadores e listas.
- `loadItems()`: monta query string dos filtros, consome `/api/produtos`, guarda resultado em `state.items`, cria tabela e registra eventos dos botões.
- `loadMovements()`: consome `/api/movimentacoes` e mostra cronologia.
- `refreshCategoryOptions()`: atualiza o datalist e o estado de categorias usado pelo formulário.
- `loadCategories()`: carrega categorias, cria tabela e liga ações de edição/exclusão.

### Formulários e operações

- `openItemDialog(item = null)`: abre modal; `null` representa novo produto e objeto representa edição. Compartilhar formulário evita manter duas telas duplicadas.
- `openMovement(itemId = null)`: consulta produtos para montar o seletor e opcionalmente pré-seleciona o item clicado na tabela.
- `deactivateItem(id)`: pede confirmação antes de DELETE e recarrega dashboard/listagem.
- `openCategoryDialog(category = null)`: modal reutilizado para criar ou editar categoria.
- `deleteCategory(id)`: confirma, chama DELETE e atualiza tabela; se houver produto vinculado, mostra 409 retornado pela API.
- `debounce(fn, delay)`: aguarda usuário parar de digitar antes de pesquisar, reduzindo chamadas por tecla.
- `init()`: consulta `/api/auth/me`; restaura painel quando a sessão existe, caso contrário mostra login.

### Event listeners

Os `addEventListener` conectam ações HTML às funções acima: submit dos formulários, clique de navegação, abertura/fechamento dos modais, mudança do tipo de movimentação e filtros. Os listeners são registrados uma vez no carregamento do arquivo; os botões gerados dinamicamente recebem listener depois que `innerHTML` atualiza a tabela.

## 5. HTML — explicação dos blocos e das 70 divs

O arquivo `public/index.html` recebeu comentários `<!-- DIV — ... -->` antes de cada uma das 70 `div` existentes. A estrutura é organizada por contexto:

### Tela de login

- `#toast`: região `aria-live` para feedback sem interromper o usuário.
- `.login-wrap`: centraliza o cartão.
- `.login-card`: agrupa marca, descrição e formulário.
- `#login-form`: campos de login e senha e área de erro.

### Aplicação autenticada

- `#app-shell`: raiz do sistema, começa com `hidden`.
- `aside.sidebar`: navegação lateral; `nav` traz `data-page` para `goPage()`.
- `.sidebar-brand`, `.brand-mark` e `.sidebar-bottom`: identidade e conta ativa.
- `main.main-content`: conteúdo exibido à direita da navegação.
- `header.topbar`: título e botão de ação rápida.

### Dashboard

- `#page-dashboard`: boas-vindas e indicadores.
- `.welcome-row`: saudação e data.
- `.stats-grid`: quatro cards (`article`) com totais, consumíveis, equipamentos e estoque baixo.
- `.dashboard-grid`: dois painéis — itens que precisam de reposição e movimentos recentes.
- `#low-stock-list` e `#recent-list`: pontos de montagem preenchidos pelo JavaScript; começam vazios para que a API seja a fonte dos dados.

### Produtos, categorias e movimentações

- `#page-items`: barra de título, filtro, busca e `#items-table`.
- `#page-categories`: título e `#categories-table`.
- `#page-movements`: título e `#movements-table`.
- IDs `items-table`, `categories-table` e `movements-table` são contratos entre HTML e app.js; não renomear sem atualizar os seletores JavaScript.

### Diálogos e formulários

- `dialog#item-dialog`: cadastro/edição de produto; `#item-form` usa `name` nos campos para montar `FormData`.
- `dialog#category-dialog`: cadastro/edição de categoria.
- `dialog#movement-dialog`: seleção do produto, tipo, quantidade, motivo e responsável.
- `data-close` identifica qual dialog deve ser fechado; `showModal()`/`close()` usam a API nativa do elemento `dialog`.
- `label for` corresponde ao `id` do controle, melhorando acessibilidade e área clicável.
- `required`, `min`, `max`, `maxlength` e `step` oferecem validação básica no navegador; backend e banco repetem as regras porque cliente não é fonte confiável.

## 6. CSS — grupos de estilo

`public/styles.css` tem comentários por grupos de regras:

- `:root`: variáveis de cores e tipografia.
- Reset/base: `box-sizing`, margens, fonte herdada e classes utilitárias (`hidden`, `muted`, `small`).
- `.login-*`: tela e cartão de autenticação.
- `.app-shell`, `.sidebar`, `.nav-*`: estrutura da navegação.
- `.main-content`, `.topbar`, `.page`: área principal.
- `.stats-grid`, `.stat-card`, `.dashboard-grid`, `.panel`: cartões e painéis.
- `.data-table`, `.badge`, `.activity`: tabelas e histórico.
- `.filter-bar`, `.search-box`: busca e filtros.
- `.modal`, `.form-grid`, `.modal-actions`: diálogos e formulários.
- `.toast`: mensagens de feedback.
- `@media (max-width: 1100px)`: adapta tablet e janelas menores.
- `@media (max-width: 720px)`: navegação horizontal, margens reduzidas e formulários em uma coluna.

As classes são preferidas a estilos inline para manter apresentação separada da estrutura HTML e permitir alterações de tema em um único arquivo.

## 7. Banco de dados — `src/schema.sql`

- `app_users`: login único, hash, nome, perfil permitido por `CHECK`, estado ativo e data de criação.
- `categories`: nome único, descrição e datas de criação/atualização.
- `items`: produto/equipamento, categoria FK, preço `NUMERIC(12,2)`, tipo limitado por `CHECK`, saldo e mínimo não negativos, série/patrimônio e localização.
- `movements`: item FK, tipo, quantidade, saldo anterior/novo, motivo, responsável, usuário e data.
- `ON DELETE RESTRICT`: protege categorias/produtos referenciados.
- `UNIQUE`: impede duplicidade de login/categoria/código/patrimônio onde definido.
- `CHECK`: aplica regras também no banco, não apenas no Express.
- Índices: aceleram buscas por nome, categoria, histórico de produto e saldos baixos.

## 8. Arquivos de configuração que não aceitam comentários inline

- `package.json` e `package-lock.json` são JSON; comentários `//` quebrariam a sintaxe. Por isso, scripts e dependências são explicados neste guia e no README.
- `insomnia/EstoqueJa_Insomnia_Collection.json` também é JSON importável; não inserir comentários dentro dele. A coleção é explicada em `insomnia/README_Insomnia.md`.
- `.env.example` aceita comentários `#` e documenta cada variável. `.env` real nunca deve ser versionado.
- `.gitignore` aceita comentários `#`; lista dependências, credenciais e saídas locais que não devem entrar no Git.

## 9. Cuidados ao alterar o projeto

1. Ao criar endpoint, valide entrada, use query parametrizada, defina status HTTP e atualize a tabela de endpoints no README.
2. Ao alterar campos de produto, verifique `schema.sql`, `products.js`, `public/index.html`, `public/app.js`, coleção Insomnia e exemplos da documentação.
3. Ao alterar sessão, confira `server.js`, `auth.js`, `requireAuth`, cookie `estoque.sid` e `trust proxy` no Render.
4. Não remova `FOR UPDATE`, `BEGIN`, `COMMIT` ou `ROLLBACK` das movimentações sem substituir a proteção contra concorrência.
5. Não troque `esc()` por interpolação direta em `innerHTML` para texto de API.
6. Nunca comite `.env`, `DATABASE_URL`, senha do banco ou `SESSION_SECRET`.
7. `schema.sql` cria uma estrutura nova; alterações em banco já populado devem ser feitas com migrações controladas, não executando scripts destrutivos sem backup.

## 10. Como verificar depois da documentação

Na pasta do projeto:

```bash
npm install
node --check src/server.js
node --check src/db.js
node --check src/middleware/auth.js
node --check src/routes/auth.js
node --check src/routes/dashboard.js
node --check src/routes/categories.js
node --check src/routes/products.js
node --check src/routes/movements.js
node --check public/app.js
npm start
```

Os comentários não devem alterar comportamento. Faça também os testes no ambiente de homologação/Render: login, CRUD de categoria/produto, filtro de estoque baixo, entrada, saída, saída acima do saldo (400), categoria vinculada (409) e histórico individual.
