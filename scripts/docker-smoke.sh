#!/usr/bin/env bash
# Instala o servidor do zero com o compose.yaml e passa pelo que o guia promete: primeiro
# administrador, importação do banco do desktop, backup, restauração e reinício.
#
#   docker build -t ghcr.io/fraviofii/ca-planner:smoke . && bash scripts/docker-smoke.sh
#
# Usa um projeto do Compose próprio (ca-planner-smoke), que apaga no fim.
set -euo pipefail
cd "$(dirname "$0")/.."

export CA_PLANNER_VERSION=${CA_PLANNER_VERSION:-smoke} CA_PLANNER_PORT=${CA_PLANNER_PORT:-3988} PUBLIC_URL= TRUST_PROXY=false
BASE=http://127.0.0.1:$CA_PLANNER_PORT
tmp=$(mktemp -d)
dc() { docker compose -p ca-planner-smoke --env-file /dev/null "$@"; }
finish() { code=$?; [ $code = 0 ] || dc logs --tail 40; dc down -v --timeout 5 >/dev/null 2>&1; rm -rf "$tmp"; exit $code; }
trap finish EXIT
ok() { echo "ok  $*"; }
fail() { echo "FALHOU  $*" >&2; exit 1; }
api() { curl -sS -b "$tmp/c" -c "$tmp/c" -H "Origin: $BASE" -H 'Content-Type: application/json' "$@"; }
sum() { api "$BASE/api/categories" | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>console.log(JSON.parse(s).groups.map(g=>g.name).join(",")))'; }

dc up -d --wait --pull never 2>/dev/null
ok "subiu e o health check passou"
[ "$(curl -s -o /dev/null -w '%{http_code}' $BASE/api/transactions)" = 401 ] || fail "pede login"
[ "$(curl -s -o /dev/null -w '%{http_code}' $BASE/transacoes)" = 200 ] || fail "entrega a interface"
[ "$(dc exec -T app id -u)" = 1000 ] || fail "roda como root"
[ -z "$(dc exec -T app sh -c 'find /app -name ".env*" -o -name "*.db" -o -name .secret-key')" ] || fail "há dados ou segredos na imagem"
[ "$(dc exec -T app date +%Z)" != UTC ] || [ "$(dc exec -T app node -p 'new Date(0).getHours()')" = 21 ] || fail "fuso"
ok "login exigido, sem root, nada de dados na imagem, fuso de São Paulo"

token=$(dc logs app | grep -o 'definir-senha#[A-Za-z0-9_-]*' | tail -1 | cut -d'#' -f2)
api "$BASE/api/auth/link" -d "{\"token\":\"$token\",\"name\":\"Chefe\",\"email\":\"chefe@x.test\",\"password\":\"senha bem comprida\"}" | grep -q true || fail "link do registro"
ok "primeiro administrador criado pelo link do registro"

node --no-warnings - "$tmp/desktop.db" <<'JS'
const { applyMigrations } = require("./scripts/migrate.cjs");
const { DatabaseSync } = require("node:sqlite");
const file = process.argv[2];
applyMigrations(file, "prisma/migrations");
const db = new DatabaseSync(file);
db.exec(`INSERT INTO "User"(id,name,updatedAt) VALUES('local','Usuário local',1);
  INSERT INTO "Account"(id,userId,externalId,name,balanceCents,updatedAt) VALUES('a','local','ea','Conta',12345,1);`);
const add = db.prepare(`INSERT INTO "Transaction"(id,userId,externalId,accountId,date,amountCents,description,raw,updatedAt) VALUES(?,'local',?,'a',?,?,'Compra',?,1)`);
db.exec("BEGIN");
for (let i = 0; i < 20000; i++) add.run(`t${i}`, `e${i}`, Date.UTC(2026, 0, 1 + (i % 300)), -100 - i, "x".repeat(800));
db.exec("COMMIT");
JS
dc exec -T app ca-planner import-db --file - --user chefe@x.test < "$tmp/desktop.db" > "$tmp/import" || { cat "$tmp/import"; fail "comando de importação"; }
grep -q 'Transações: 20000 · -R\$.2.019.900,00' "$tmp/import" || { cat "$tmp/import"; fail "importação"; }
ok "20 mil transações importadas pela entrada padrão, com a soma certa"
dc exec -T app ca-planner import-db --file - --user chefe@x.test < "$tmp/desktop.db" 2>/dev/null && fail "importou duas vezes"

dc exec -T app ca-planner backup --stdout > "$tmp/backup.db"
before=$(sum)
api "$BASE/api/category-groups" -d '{"name":"Depois do backup"}' >/dev/null
[ "$(sum)" != "$before" ] || fail "o grupo novo não apareceu"
dc exec -T app ca-planner restore --file - < "$tmp/backup.db" >/dev/null
[ "$(api -o /dev/null -w '%{http_code}' "$BASE/api/categories")" = 401 ] || fail "a sessão sobreviveu à restauração"
api "$BASE/api/auth/login" -d '{"email":"chefe@x.test","password":"senha bem comprida"}' | grep -q true || fail "entrar depois de restaurar"
[ "$(sum)" = "$before" ] || fail "a restauração não voltou ao estado do backup"
ok "backup e restauração com o servidor no ar"

SECONDS=0
dc stop -t 20 app 2>/dev/null
[ $SECONDS -lt 10 ] || fail "demorou ${SECONDS}s para parar"
dc up -d --force-recreate --wait --pull never 2>/dev/null
[ "$(sum)" = "$before" ] || fail "os dados ou a sessão não sobreviveram"
dc logs app | grep -q definir-senha && fail "anunciou outro link de administrador"
ok "parou em ${SECONDS}s com a volta; dados e sessão continuam"
