/** Empacotamento do CA Planner Connect: só as telas, sem servidor nem banco. */
const { existsSync } = require("node:fs");
const path = require("node:path");
const standalone = require("./electron-builder.config.cjs");

module.exports = {
  electronVersion: standalone.electronVersion,
  copyright: standalone.copyright,
  // Outro id, nome, ícone e pasta de dados: os dois apps convivem no mesmo computador.
  appId: "com.fraviofii.ca-planner.connect",
  productName: "CA Planner Connect",
  extraMetadata: { name: "ca-planner-connect", main: "connect.cjs", description: "CA Planner conectado ao seu servidor." },
  artifactName: "CA-Planner-Connect-${version}-${arch}.${ext}",
  directories: { output: "../../release/connect", buildResources: "build-connect" },
  beforePack: () => {
    if (!existsSync(path.resolve(__dirname, "../web/out/index.html"))) throw new Error("Falta a interface. Rode `npm run build` antes.");
  },
  files: ["connect.cjs", "connect/**/*", "window.cjs", "preload.cjs", "package.json", "!node_modules/**/*"],
  extraResources: [
    { from: "../web/out", to: "web", filter: ["**/*"] },
    { from: "../../packages/core/src/api-version.json", to: "api-version.json" },
  ],
  mac: standalone.mac,
  dmg: { title: "CA Planner Connect ${version}" },
  win: standalone.win,
  nsis: { artifactName: "CA-Planner-Connect-Setup-${version}-${arch}.${ext}" },
  linux: standalone.linux,
};
