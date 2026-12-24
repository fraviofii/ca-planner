/**
 * CA Planner Connect: as mesmas telas, com os dados num servidor CA Planner.
 *
 * Não tem banco nem servidor. As telas vêm dentro do app, num endereço só dele
 * (app://ca-planner), e o que elas pedem a /api este processo repassa ao servidor, com a
 * sessão que só ele conhece (ver connect/server.cjs).
 */
const { app, dialog, Menu, protocol, safeStorage, session } = require("electron");

app.setName("CA Planner Connect"); // também é a pasta de dados, separada da do app autônomo
const dns = require("node:dns/promises");
const path = require("node:path");
const { createServerLink, json } = require("./connect/server.cjs");
const { createStore } = require("./connect/store.cjs");
const { servePage } = require("./connect/pages.cjs");
const { createWindow } = require("./window.cjs");

const ROOT = app.isPackaged ? process.resourcesPath : path.join(__dirname, "..", "..");
const WEB = app.isPackaged ? path.join(ROOT, "web") : path.join(ROOT, "apps", "web", "out");
const VERSION = app.isPackaged ? path.join(ROOT, "api-version.json") : path.join(ROOT, "packages", "core", "src", "api-version.json");
const HOME = "app://ca-planner";
const SYSTEM = { darwin: "Mac OS", win32: "Windows" }[process.platform] ?? "Linux";

protocol.registerSchemesAsPrivileged([{ scheme: "app", privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } }]);

/** O cofre de senhas do sistema. No Linux sem um, o Electron "cifra" com chave pública: não serve. */
function systemVault() {
  if (!safeStorage.isEncryptionAvailable()) return null;
  if (process.platform === "linux" && safeStorage.getSelectedStorageBackend() === "basic_text") return null;
  return { encrypt: (text) => safeStorage.encryptString(text), decrypt: (data) => safeStorage.decryptString(data) };
}

function start() {
  const ses = session.fromPartition("connect"); // sem "persist:": nada do que passa pela janela vai para o disco
  ses.setPermissionRequestHandler((_wc, permission, allow) => allow(permission === "clipboard-sanitized-write"));

  const link = createServerLink({
    fetch: (url, init) => ses.fetch(url, init),
    lookup: dns.lookup,
    clientVersion: require(VERSION).api,
    userAgent: `CAPlannerConnect/${app.getVersion()} (${SYSTEM})`,
    store: createStore(app.getPath("userData"), systemVault()),
  });

  ses.protocol.handle("app", async (req) => {
    const { host, pathname } = new URL(req.url);
    if (host !== "ca-planner") return json(404, { error: "Endereço não existe." });
    if (pathname === "/api" || pathname.startsWith("/api/")) return link.forward(req);
    if (pathname === "/connect/state") return json(200, { server: link.server });
    if (pathname === "/connect/server" && req.method === "POST") {
      const { address, acceptHttp } = await req.json().catch(() => ({}));
      return link.choose(address, acceptHttp);
    }
    if (pathname.startsWith("/connect/")) return servePage(path.join(__dirname, "connect", "setup"), pathname.slice("/connect".length));
    return servePage(WEB, pathname);
  });

  let win = null;
  const open = (page = link.server ? "/" : "/connect/") => {
    win = createWindow({ title: "CA Planner Connect", home: HOME, webPreferences: { session: ses, additionalArguments: ["--ca-planner-connect"] } });
    win.on("closed", () => (win = null));
    win.loadURL(HOME + page);
  };

  Menu.setApplicationMenu(
    Menu.buildFromTemplate([
      ...(process.platform === "darwin" ? [{ role: "appMenu" }] : []),
      { label: "Servidor", submenu: [{ label: "Trocar de servidor…", click: () => (win ? win.loadURL(`${HOME}/connect/`) : open("/connect/")) }, ...(process.platform === "darwin" ? [] : [{ type: "separator" }, { role: "quit", label: "Sair" }])] },
      { role: "editMenu", label: "Editar" },
      { role: "viewMenu", label: "Exibir" },
      { role: "windowMenu", label: "Janela" },
    ]),
  );

  open();
  app.on("activate", () => !win && open());
  app.on("second-instance", () => {
    if (!win) return open();
    if (win.isMinimized()) win.restore();
    win.focus();
  });
}

// Duas cópias abertas brigariam pela mesma sessão guardada.
if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.whenReady().then(() => {
    try {
      start();
    } catch (e) {
      dialog.showErrorBox("CA Planner Connect não conseguiu iniciar", String(e?.message ?? e));
      app.quit();
    }
  });
  app.on("window-all-closed", () => app.quit());
}
