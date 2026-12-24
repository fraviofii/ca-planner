/**
 * Processo principal do Electron.
 *
 * Três modos:
 *  - Desenvolvimento (npm run electron:dev): NEXT_DEV_URL aponta para os servidores de
 *    desenvolvimento já em execução e a janela só carrega essa URL.
 *  - A partir da pasta do projeto (npm run electron): usa o servidor e a interface que o
 *    `npm run build` deixou nas pastas de build.
 *  - Empacotado (.app/.dmg): os mesmos dois, que vieram em Resources.
 *
 * Nos dois últimos o servidor "standalone" roda num processo Node à parte — o próprio
 * binário do Electron com ELECTRON_RUN_AS_NODE — numa porta livre de 127.0.0.1, e é ele
 * quem entrega também a interface (apps/web/out).
 *
 * Fora do desenvolvimento, as migrações são aplicadas antes de abrir a janela, para o
 * banco existir na primeira execução (ver scripts/migrate.cjs — sem CLI do Prisma).
 *
 * O banco fica onde o .env mandar (DATABASE_URL). Sem .env — que é o caso do app
 * empacotado —, usa a pasta userData do sistema.
 */
const { app, BrowserWindow, session, shell, dialog } = require("electron");

// Sem isto o Electron nomeia a pasta de dados pelo `name` do package.json ("ca-planner").
// O nome de exibição é o que o usuário procura em ~/Library/Application Support.
app.setName("CA Planner");
const path = require("node:path");
const http = require("node:http");
const net = require("node:net");
const fs = require("node:fs");
const crypto = require("node:crypto");
const { spawn } = require("node:child_process");

const PACKAGED = app.isPackaged;
const ROOT = PACKAGED ? process.resourcesPath : path.join(__dirname, "..", "..");
const PATHS = PACKAGED
  ? {
      server: path.join(ROOT, "server", "apps", "api", "server.js"),
      web: path.join(ROOT, "web"),
      migrations: path.join(ROOT, "migrations"),
      migrate: path.join(ROOT, "migrate.cjs"),
    }
  : {
      server: path.join(ROOT, "apps", "api", ".next", "standalone", "apps", "api", "server.js"),
      web: path.join(ROOT, "apps", "web", "out"),
      migrations: path.join(ROOT, "prisma", "migrations"),
      migrate: path.join(ROOT, "scripts", "migrate.cjs"),
    };
const { applyMigrations } = require(PATHS.migrate);

// Só a execução a partir da pasta do projeto tem .env; o app empacotado não carrega
// dependência nenhuma aqui — o que ele precisa está em Resources.
if (!PACKAGED) require("dotenv").config({ path: path.join(ROOT, ".env"), quiet: true });

if (!process.env.DATABASE_URL) {
  const dbPath = path.join(app.getPath("userData"), "ca_planner.db");
  process.env.DATABASE_URL = `file:${dbPath}`;
}

// A chave que cifra os segredos no banco fica ao lado do .db. Resolvemos aqui, com o
// caminho absoluto, porque o cwd do Electron varia conforme o app é aberto.
const DB_FILE = resolveDbFile(process.env.DATABASE_URL);
process.env.DATABASE_URL = `file:${DB_FILE}`; // o servidor roda noutra pasta: precisa do absoluto
if (!process.env.CA_PLANNER_KEY_FILE) {
  process.env.CA_PLANNER_KEY_FILE = path.join(path.dirname(DB_FILE), ".secret-key");
}

/** "file:../data/x.db" → caminho absoluto (o relativo é a partir de prisma/, como no CLI). */
function resolveDbFile(url) {
  const raw = url.replace(/^file:/, "").split("?")[0];
  return path.isAbsolute(raw) ? raw : path.resolve(ROOT, "prisma", raw);
}

function ensureDatabase() {
  const applied = applyMigrations(DB_FILE, PATHS.migrations);
  if (applied.length) console.log(`Banco atualizado: ${applied.join(", ")}`);
}

/** Uma porta livre em 127.0.0.1 — o app nunca briga por uma porta fixa. */
function freePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });
}

/**
 * Sobe o servidor standalone. Roda em outro processo porque o `server.js` do
 * Next espera um Node de verdade; o binário do Electron faz esse papel com
 * ELECTRON_RUN_AS_NODE.
 */
let serverProcess = null;
/** Só a janela deste app conhece; o servidor recusa quem não o envia (ver auth/origin.ts). */
const LOCAL_TOKEN = crypto.randomBytes(32).toString("hex");
async function startServer() {
  if (!fs.existsSync(PATHS.server)) {
    throw new Error(PACKAGED ? `Servidor não encontrado em ${PATHS.server}.` : "Build não encontrado. Rode `npm run build` antes (ou use `npm run electron`).");
  }
  const port = await freePort();
  const url = `http://127.0.0.1:${port}`;

  serverProcess = spawn(process.execPath, [PATHS.server], {
    cwd: path.dirname(PATHS.server),
    env: { ...process.env, ELECTRON_RUN_AS_NODE: "1", PORT: String(port), HOSTNAME: "127.0.0.1", CA_PLANNER_MODE: "local", CA_PLANNER_LOCAL_TOKEN: LOCAL_TOKEN, CA_PLANNER_WEB_DIR: PATHS.web },
    stdio: ["ignore", "inherit", "inherit"],
  });
  serverProcess.on("exit", (code) => {
    serverProcess = null;
    if (code) console.error(`Servidor encerrou com código ${code}.`);
  });

  await waitFor(`${url}/api/config`, 30_000);
  return url;
}

/** Espera o servidor responder — subir o Next leva um instante. */
function waitFor(url, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  return new Promise((resolve, reject) => {
    const attempt = () => {
      if (!serverProcess) return reject(new Error("O servidor encerrou antes de responder."));
      const req = http.get(url, (res) => {
        res.resume();
        resolve();
      });
      req.on("error", () => {
        if (Date.now() > deadline) reject(new Error("O servidor não respondeu a tempo."));
        else setTimeout(attempt, 200);
      });
    };
    attempt();
  });
}

function createWindow(url) {
  const win = new BrowserWindow({
    width: 1400,
    height: 900,
    minWidth: 960,
    minHeight: 600,
    title: "CA Planner",
    webPreferences: {
      preload: path.join(__dirname, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  // Links externos (Meu Pluggy, Dashboard) abrem no navegador do sistema.
  win.webContents.setWindowOpenHandler(({ url: target }) => {
    if (!target.startsWith(url)) {
      shell.openExternal(target);
      return { action: "deny" };
    }
    return { action: "allow" };
  });
  win.loadURL(url);
  return win;
}

app.whenReady().then(async () => {
  try {
    let url = process.env.NEXT_DEV_URL;
    if (!url) {
      ensureDatabase();
      url = await startServer();
      session.defaultSession.webRequest.onBeforeSendHeaders({ urls: [`${url}/*`] }, ({ requestHeaders }, callback) => {
        callback({ requestHeaders: { ...requestHeaders, "x-ca-planner-local": LOCAL_TOKEN } });
      });
    }
    console.log(`CA Planner em ${url} — banco: ${DB_FILE}`);
    createWindow(url);
    app.on("activate", () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow(url);
    });
  } catch (e) {
    dialog.showErrorBox("CA Planner não conseguiu iniciar", String(e && e.message ? e.message : e));
    app.quit();
  }
});

app.on("window-all-closed", () => {
  app.quit();
});

// O servidor é filho deste processo: sai junto, senão fica uma porta pendurada.
app.on("will-quit", () => {
  if (serverProcess) serverProcess.kill();
});
