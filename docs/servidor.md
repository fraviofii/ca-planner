# CA Planner no seu servidor

Uma imagem Docker com a interface e a API, para várias pessoas, cada uma com a sua conta.
Precisa de Docker com Compose 2.23.1 ou mais novo, em Intel/AMD ou ARM de 64 bits.

> Quem controla esta máquina tem o banco e a chave, e consegue ler os dados de todos. O app
> não mostra ao administrador as finanças dos outros, mas um link de troca de senha abre a
> conta da pessoa para quem o usar. Escolha administradores em quem todos confiem.

## Instalar

Numa pasta vazia, baixe o `compose.yaml` deste repositório e crie ao lado um arquivo `.env`:

```bash
CA_PLANNER_VERSION=latest           # ou um número de versão
CA_PLANNER_BIND=192.168.0.10        # o IP desta máquina na rede de casa ou na VPN
PUBLIC_URL=http://192.168.0.10:3000 # o endereço que as pessoas vão digitar
```

Sem `CA_PLANNER_BIND`, só a própria máquina acessa. Evite `0.0.0.0`: o Docker passa por
cima do firewall (ufw) e abriria o servidor para todas as redes.

```bash
docker compose up -d
docker compose logs app     # mostra o link que cria o primeiro administrador
```

Abra o link, crie a conta e convide as outras pessoas em **Configurações › Usuários**. Se o
link vencer (24 horas), `docker compose restart app` gera outro.

Com `PUBLIC_URL` definido, o app só aceita alterações vindas desse endereço: quem entrar por
outro (`localhost`, por exemplo) vê "Pedido recusado".

Numa rede de casa comum, em `http`, a senha viaja sem cifra. Prefira uma VPN, ou ligue o
HTTPS.

| Opção | Para quê | Padrão |
|---|---|---|
| `CA_PLANNER_VERSION` | versão da imagem | `latest` |
| `CA_PLANNER_BIND` / `CA_PLANNER_PORT` | onde o servidor atende | `127.0.0.1` / `3000` |
| `PUBLIC_URL` | endereço que as pessoas usam; `https` liga o cookie seguro | — |
| `TRUST_PROXY` | `true` só atrás de um proxy seu | `false` |
| `TZ` | fuso, que decide quando começa o dia seguinte | `America/Sao_Paulo` |

## CA Planner Connect

Quem preferir um aplicativo ao navegador instala o **CA Planner Connect**, que vem em cada
[release](https://github.com/fraviofii/ca-planner/releases) para macOS, Windows e Linux. Na
primeira vez ele pede o endereço do servidor (o de `PUBLIC_URL`) e depois o mesmo e-mail e
senha da web. Funciona só com conexão.

- Convive com o app autônomo no mesmo computador; os dados dos dois são separados.
- A sessão fica cifrada pelo cofre de senhas do sistema. No Linux sem um cofre, ela dura até
  fechar o app.
- Endereço em `http` só na rede de casa ou na VPN, e com aviso.
- Se o servidor e o aplicativo forem de versões que não se entendem, ele diz qual dos dois
  atualizar.
- Convites e trocas de senha se abrem no navegador.

## Assistentes de IA

O Claude Desktop, o Claude Code ou outro assistente que fale MCP pode consultar as finanças de
uma pessoa, só para leitura. Nasce desligado: um administrador liga em **Configurações ›
Assistentes de IA**, o que não lhe dá as finanças de ninguém. O passo a passo está em
[assistentes.md](assistentes.md).

## HTTPS

Com um domínio apontado para a máquina e as portas 80 e 443 abertas, o Caddy obtém e renova
o certificado. No `.env`:

```bash
CA_PLANNER_BIND=127.0.0.1
PUBLIC_URL=https://financas.exemplo.com
TRUST_PROXY=true
```

```bash
docker compose --profile https up -d
```

Todos entram de novo. Mantenha `CA_PLANNER_BIND` em `127.0.0.1`: com `TRUST_PROXY` ligado,
ninguém pode chegar ao app sem passar pelo Caddy.

## Backup

São duas coisas, guardadas em lugares diferentes: o banco e a chave que cifra as credenciais
da Pluggy. O banco pode ser copiado com o servidor no ar.

```bash
umask 077
docker compose exec -T app ca-planner backup --stdout > ca_planner-$(date +%F).db
docker compose cp app:/key/.secret-key ./secret-key     # uma vez; ela não muda
```

O banco tem o histórico bancário de todos, sem cifra: guarde-o como guardaria um extrato.
Sem a chave nada se perde além das credenciais da Pluggy, que cada pessoa digita de novo.

## Restaurar

```bash
docker compose exec -T app ca-planner restore --file - < ca_planner-2026-12-24.db
```

O arquivo é conferido antes, aceita versões anteriores do CA Planner, e o que havia no
servidor fica guardado ao lado do banco. Todos precisam entrar de novo.

Numa máquina nova, suba o servidor, devolva a chave e restaure:

```bash
docker compose up -d
docker compose cp ./secret-key app:/key/.secret-key
docker compose exec -u root app chown node:node /key/.secret-key
docker compose restart app
docker compose exec -T app ca-planner restore --file - < ca_planner-2026-12-24.db
```

**Teste o seu backup** de vez em quando, sem tocar no servidor de verdade: noutra pasta, com
o mesmo `compose.yaml` e outra porta.

```bash
CA_PLANNER_PORT=3999 docker compose -p ca-teste up -d --wait
CA_PLANNER_PORT=3999 docker compose -p ca-teste exec -T app ca-planner restore --file - < ca_planner-2026-12-24.db
# entre em http://localhost:3999 com a sua senha e confira; depois:
docker compose -p ca-teste down -v      # apaga só o servidor de teste
```

## Trazer o histórico do app de desktop

1. Convide a pessoa (ou use a sua conta de administrador). A conta precisa estar sem dados
   bancários e sem planejamento.
2. Feche o app de desktop e ache o `ca_planner.db`: no macOS em
   `~/Library/Application Support/CA Planner`, no Windows em `%APPDATA%\CA Planner`, no Linux
   em `~/.config/CA Planner`.
3. No servidor:

   ```bash
   docker compose exec -T app ca-planner import-db --file - --user voce@exemplo.com < ca_planner.db
   ```

O arquivo original não é alterado, e a importação é tudo ou nada. No fim aparecem as
contagens e as somas, para conferir com o desktop. As credenciais da Pluggy não vêm junto:
cadastre-as de novo em **Conexões**.

## Atualizar

```bash
docker compose exec -T app ca-planner backup --stdout > antes-de-atualizar.db
docker compose pull && docker compose up -d --wait
```

Ao iniciar, o servidor atualiza o banco, com uma cópia antes e tudo ou nada. Se falhar, ele
não abre: `docker compose logs app` diz por quê. Para voltar à versão anterior, ponha o
número dela em `CA_PLANNER_VERSION` e restaure o backup feito antes.

As cópias automáticas (`ca_planner.db.antes-de-…`) ficam no volume e ocupam espaço. Para ver
e apagar as que não servem mais:

```bash
docker compose exec app sh -c 'ls -lh /data'
docker compose exec app rm /data/ca_planner.db.antes-de-NOME
```

## Esqueci a senha

O administrador gera um link em **Configurações › Usuários**. Se quem esqueceu foi o único
administrador:

```bash
docker compose exec app ca-planner user-link --user voce@exemplo.com
```
