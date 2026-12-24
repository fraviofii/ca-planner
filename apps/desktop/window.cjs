/** A janela, igual no app autônomo e no Connect. */
const { BrowserWindow, shell } = require("electron");
const path = require("node:path");

/** Links externos (Meu Pluggy, Dashboard) abrem no navegador do sistema; só páginas da web. */
function openOutside(url) {
  if (/^https?:\/\//i.test(url)) shell.openExternal(url);
}

/** @param {{ title: string, home: string, webPreferences?: object }} options home: endereço das nossas páginas */
function createWindow({ title, home, webPreferences }) {
  const win = new BrowserWindow({
    width: 1400,
    height: 900,
    minWidth: 960,
    minHeight: 600,
    title,
    webPreferences: { preload: path.join(__dirname, "preload.cjs"), contextIsolation: true, nodeIntegration: false, ...webPreferences },
  });
  const ours = (url) => url === home || url.startsWith(`${home}/`);
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (ours(url)) return { action: "allow" };
    openOutside(url);
    return { action: "deny" };
  });
  win.webContents.on("will-navigate", (event, url) => {
    if (ours(url)) return;
    event.preventDefault();
    openOutside(url);
  });
  return win;
}

module.exports = { createWindow };
