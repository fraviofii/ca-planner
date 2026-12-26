# CA Planner

Gestão de finanças pessoais. Coleta os lançamentos das contas bancárias via Pluggy (Open
Finance), guarda em um banco SQLite local e permite categorizar cada lançamento com uma
árvore de categorias própria (grupo › categoria).

A interface é uma SPA estática e a API é um servidor à parte; o aplicativo de desktop
(Electron) leva os dois dentro, sem login. O mesmo servidor também atende várias pessoas,
cada uma com a sua conta (ver [Modo servidor](#modo-servidor)).

Sucessor da skill `extrato-bancario` (`~/financas/SkillFinanceIntegrator`): o cliente da
Pluggy foi portado de Python para TypeScript e o destino deixou de ser o Wallet — os
lançamentos ficam aqui.

## Stack

Node 22 · Next.js 15 (App Router) · React 19 · Prisma 6 + SQLite · Tailwind 4 · Electron.

## Configuração

```bash
npm install
cp .env.example .env          # edite com suas credenciais da Pluggy
npm run db:migrate            # cria data/ca_planner.db e aplica as migrações
npm run db:seed               # categorias iniciais (pt-BR); idempotente
```

`.env`:

| Variável | Para quê |
|---|---|
| `DATABASE_URL` | `file:../data/ca_planner.db` (relativo à pasta `prisma/`) |
| `PLUGGY_CLIENT_ID` / `PLUGGY_CLIENT_SECRET` | opcional, retaguarda; o normal é cadastrar pela interface |
| `CA_PLANNER_MODE` | `local` (sem login, só esta máquina; o padrão a partir desta pasta e no desktop) ou `server` (com login; o padrão do servidor construído) |
| `PUBLIC_URL` | modo servidor; o endereço que as pessoas usam. Com `https`, o cookie passa a exigir conexão segura |
| `TRUST_PROXY` | modo servidor; `true` só atrás de um proxy seu, para contar tentativas de login por endereço de rede |
| `CA_PLANNER_KEY_FILE` | opcional; onde fica a chave que cifra os segredos (padrão `data/.secret-key`) |

### Credenciais da Pluggy

Cadastre `clientId` e `clientSecret` em **Conexões › Credenciais da Pluggy**. Ao salvar, o app
testa as credenciais em `POST /auth` e só grava se a Pluggy aceitar. O `clientSecret` é
gravado cifrado (AES-256-GCM) na tabela `Setting`; a chave fica em `data/.secret-key`
(criada na primeira vez, permissão 0600) e nunca entra no banco — copiar só o `.db` não
expõe o secret. Faça backup dos dois arquivos juntos.

Os `itemId` de cada banco também ficam no banco, cadastrados na mesma tela.

### Vincular as contas (uma vez)

1. Conecte cada banco em [meu.pluggy.ai](https://meu.pluggy.ai).
2. No Dashboard, abra a aplicação, use o botão de demo com o conector **MeuPluggy** e
   autorize **uma vez por banco**. Cada autorização cria um *item*; copie o id.
3. Em **Conexões**, adicione o item com um apelido (ex.: `Santander PF`).

## Uso

```bash
npm run dev            # http://localhost:3000 (a API fica em 127.0.0.1:3001)
npm run electron:dev   # desktop em desenvolvimento (sobe os dois servidores e abre a janela)
npm run electron       # desktop autônomo: build + servidor embutido
npm run build && npm start   # build de produção, interface e API em http://127.0.0.1:3000
npm test               # testes das regras e de todas as rotas, com um banco temporário
npm run admin -- --help      # backup, restauração, importação e link de senha
npm run typecheck      # tipos de todos os pacotes
npm run dist           # empacota o app do macOS (.dmg em release/)
npm run dist:win       # empacota o app do Windows (instalador .exe em release/)
npm run dist:linux     # empacota o app do Linux (.AppImage em release/)
```

### App de desktop empacotado

`npm run dist` gera `release/CA-Planner-<versão>-arm64.dmg` (Apple Silicon). Dentro do
app vão a interface, o servidor Next em modo `standalone`, as migrações e o engine do Prisma — nada
depende da pasta do projeto nem de `node_modules`.

O app **não é assinado** (não há certificado Developer ID), então na primeira vez o macOS
pede o caminho mais longo: clique com o botão direito no app › **Abrir** › **Abrir**.

Sem `.env` ao lado, o app guarda tudo em
`~/Library/Application Support/CA Planner/`: `ca_planner.db` e a chave `.secret-key`
(o nome da pasta vem do `app.setName` em `apps/desktop/main.cjs`). Um
banco novo nasce vazio — para levar o histórico desta pasta, copie os dois arquivos de
`data/` para lá com o app fechado. As migrações pendentes são aplicadas na abertura, sem
o CLI do Prisma (ver `scripts/migrate.cjs`). Antes de migrar um banco que já tem dados, o
app deixa uma cópia ao lado (`ca_planner.db.antes-de-…`), confere que nada sumiu e, se algo
não bater, desfaz tudo. A cópia tem os mesmos dados bancários: apague quando não precisar.

No Windows, `npm run dist:win` gera `release/CA-Planner-Setup-<versão>-x64.exe`. O instalador
é por usuário (não pede administrador) e instala em `%LOCALAPPDATA%\Programs\ca-planner`. Os
dados ficam em `%APPDATA%\CA Planner\`. Também sai sem assinatura: o SmartScreen pode
avisar ao abrir o instalador.

No Linux, `npm run dist:linux` gera um `.AppImage` (x64), e os dados ficam em
`~/.config/CA Planner/`.

### Publicar uma versão

O workflow [.github/workflows/release.yml](.github/workflows/release.yml) gera os três
instaladores (macOS, Windows e Linux) quando uma tag `v*` chega ao GitHub e os anexa à
release dessa tag. A versão dos instaladores vem da tag, não do `package.json`.

```bash
git tag -a v0.2.0 -m "CA Planner v0.2.0 — título" -m "O que há de novo, em texto livre."
git push origin v0.2.0
```

As notas da release seguem esta ordem:

- **Release criada antes na página de Releases** (que também cria a tag): as notas escritas
  lá são mantidas, e o workflow só anexa os instaladores.
- **Tag anotada com texto:** a mensagem da tag vira as notas.
- **Tag só com título, ou tag leve:** o título e a lista de commits desde a tag anterior.

Tags com hífen (`v0.2.0-beta.1`) viram pré-release. Para gerar de novo os instaladores de
uma tag, use **Actions › Release › Run workflow**. Isso só funciona com tags criadas depois
que o workflow entrou no repositório.

### Importar os JSON da skill

Pela tela **Conexões › Importar JSON da skill**, ou por linha de comando:

```bash
npm run import:json -- ~/financas/extratos-full/*.json
```

A conta é criada a partir do `contaId` da Pluggy; quando a conexão correspondente for
sincronizada, a conta é reconhecida e vinculada.

## Telas

- **Visão geral** — receitas, despesas e resultado do período (transferências fora),
  quebra por grupo › categoria e por conta, saldo atual reportado pela Pluggy.
- **Transações** — filtros por período, conta, categoria (inclusive "Sem categoria"),
  transferências e texto. Categoria editável inline; seleção múltipla para categorizar em
  lote; flag de transferência por clique. Mostra a categoria sugerida pela Pluggy só como
  dica. A coluna **No plano?** mostra qual item do planejamento a transação cumpriu — ≈ é
  palpite automático, ✓ é marcação sua — e permite marcar à mão (ou dizer que não estava
  no plano), com as mesmas regras e o mesmo vínculo do Fluxo de caixa. O seletor oferece
  só as ocorrências do mês da transação que nenhuma outra transação já cumpre. O botão **Sincronizar** busca lançamentos novos de todas as conexões, no período
  que está na tela (em "Tudo", nos últimos 30 dias) e mostra o resultado de cada conexão.
  O botão **Exportar** gera Excel (.xlsx), CSV ou PDF: abre com o recorte da tela e
  permite somar várias contas no mesmo arquivo e ajustar o intervalo de datas antes de
  baixar. O arquivo não tem o limite de 1000 linhas da listagem (teto de 50 mil).
- **Planejamento** — o previsto do mês: lançamentos avulsos ou recorrentes, com forma de
  pagamento (débito automático, transferência, boleto) e estado (aberto, agendado, feito).
  O estado é sempre da ocorrência — marcar setembro como feito não mexe em outubro — e pode
  ser trocado direto na lista. Em débito automático o estado fica travado em Aberto: o banco
  debita sozinho, não há o que agendar nem marcar. É informativo: quem decide o que já foi
  cumprido no Fluxo de caixa continua sendo a conciliação com as transações reais.
- **Categorias** — grupos e categorias editáveis (criar, renomear, mover, apagar). Apagar
  devolve os lançamentos para "Sem categoria".
- **Conexões** — cadastro de itens da Pluggy, sincronização por período (uma ou todas),
  contas de cada conexão (ativar/ignorar), importação de JSON e um registro da sessão.

- **Assistentes de IA** — no servidor, uma chave por assistente deixa o Claude Desktop, o
  Claude Code ou outro que fale MCP consultar as finanças de quem a criou, só para leitura. Nasce desligado; ver
  [docs/assistentes.md](docs/assistentes.md).

## Modo servidor

```bash
npm run build && npm run db:deploy
CA_PLANNER_MODE=server npm start
```

Sem administrador, o servidor escreve no registro um link que cria o primeiro (vale por 24
horas; reiniciar gera outro). Depois, em **Configurações › Usuários**, o administrador
convida as pessoas e entrega a cada uma o seu link: convite vale 72 horas, troca de senha 1
hora, e cada um funciona uma vez.

- O app não mostra ao administrador as finanças de ninguém. Mas confie em quem administra:
  um link de troca de senha abre a conta da pessoa para quem o usar (ela percebe, porque a
  senha antiga deixa de valer), e quem controla a máquina tem o banco e a chave.
- Cada pessoa cadastra as próprias credenciais da Pluggy; as do `.env` são ignoradas.
- A sessão acaba com 30 dias sem uso ou 90 no total. Trocar a senha encerra as outras.
- Depois de 10 senhas erradas, a conta espera 15 minutos.

Para deixar no ar, use a imagem Docker: [docs/servidor.md](docs/servidor.md) tem a
instalação, HTTPS, atualização, backup e a importação do banco do desktop.

O **CA Planner Connect** é um segundo app de desktop, só com as telas, que usa esse servidor
(`npm run connect` abre a partir desta pasta; `npm run dist:connect -- --linux` gera o
instalador). Ao mudar uma rota de um jeito que quebre um Connect já instalado, suba os
números de `packages/core/src/api-version.json`.

## De quem são os dados

Todo registro tem dono (`userId`). As rotas não usam o Prisma direto: `withUser`
(`apps/api/src/with-user.ts`) entrega um cliente preso a um usuário
(`packages/core/src/server/db.ts`), que filtra cada consulta e recusa o que não conhece.
Tabela nova precisa de uma regra lá; rota nova, de um caso em `tests/isolation.test.ts`. O mesmo
vale para as ferramentas dos assistentes de IA (`packages/core/src/server/assistant/tools.ts`).
No app de desktop há um usuário só, o `local`, e ele nunca aparece.

## Decisões da v1

- **Valores em centavos, inteiros, com sinal.** Negativo = saiu dinheiro, para qualquer
  tipo de conta. Cartão de crédito tem o sinal invertido na normalização (a Pluggy usa
  positivo para despesa nova no cartão).
- **Só conta corrente e poupança.** Cartões são registrados como contas *ignoradas*; a
  fatura já aparece como débito na conta corrente. Dá para ativar um cartão em Conexões,
  mas aí o pagamento da fatura precisa ser marcado como transferência para não dobrar.
- **Categorização manual.** Nada é categorizado sozinho; a categoria da Pluggy aparece como
  dica na lista. Regras automáticas ficam para uma versão futura.
- **Transferência entre contas próprias** é uma flag na transação, marcada automaticamente
  quando a Pluggy classifica como `Same person transfer` e editável. Lançamentos com a
  flag aparecem na lista mas ficam fora dos totais. Não há pareamento das duas pontas.
- **Idempotência.** A chave é o `id` da transação na Pluggy (`externalId`, único por usuário). Repetir
  um período atualiza valor/descrição/status e preserva categoria, flag e notas. Se o banco
  alterar um lançamento a ponto da Pluggy trocar o id, ele entra duplicado — a conferência
  grosseira por conta+data+valor da skill não foi trazida para não engolir lançamentos
  legítimos iguais.
- **Credenciais no banco, cifradas.** `clientSecret` cifrado com chave local fora do
  banco. `.env` continua aceito como retaguarda quando o banco não tem credenciais.
- **Saúde da conexão antes de coletar.** Consentimento vencido não dá erro na Pluggy, só
  devolve dados velhos; por isso `GET /items/{id}` é checado antes de cada sincronização e o
  erro aparece na conexão.

## Estrutura

Um workspace do npm:

```
apps/web                    a interface: Next.js exportado como arquivos estáticos (SPA)
apps/api                    a API: rotas REST em src/app/api; também entrega a interface (src/serve-web.ts)
apps/desktop                os dois apps: main.cjs (autônomo: janela + servidor local) e connect.cjs + connect/
apps/bridge                 a extensão do Claude Desktop (npm run build -w @ca-planner/bridge gera release/CA-Planner.mcpb)
packages/core/src           regras que rodam no navegador e no servidor: datas, valores, plano, tipos da API
packages/core/src/server    só no servidor: acesso ao banco por usuário, sincronização, Pluggy, segredos, exportação
prisma/                     schema, migrações e categorias iniciais
scripts/env.mjs             carrega o .env da raiz e resolve o caminho do banco
scripts/migrate.cjs         aplica as migrações sem o CLI do Prisma (node:sqlite)
scripts/start.mjs           sobe o build de produção
scripts/pack-server.mjs     confere o build e tira dele qualquer .env
scripts/import-json.ts      importação por linha de comando
tests/                      testes (Vitest)
```

## Próximos passos possíveis

Regras de categorização por palavra-chave; pareamento das duas pontas de uma transferência;
cliente direto do Inter (mTLS) como alternativa à Pluggy; exportação OFX; assinatura e
notarização do app (hoje o .dmg sai sem assinatura); build para Intel além do Apple Silicon.

## Licença

[MIT](LICENSE) © 2026 Flavio de Castro Alves Filho. Este projeto não é afiliado à Pluggy nem aos bancos citados;
as credenciais e os dados bancários ficam apenas na sua máquina.
