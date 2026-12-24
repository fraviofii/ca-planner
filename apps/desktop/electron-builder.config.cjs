/** Empacotamento do app autônomo. Caminhos relativos a apps/desktop. */
const { existsSync } = require("node:fs");
const path = require("node:path");

const REQUIRED = [
  "../../apps/api/.next/standalone/apps/api/server.js",
  "../../apps/api/.next/standalone/node_modules",
  "../../apps/web/out/index.html",
];

module.exports = {
  // O electron-builder só procura o Electron no node_modules desta pasta, e o workspace o
  // instala na raiz.
  electronVersion: require("electron/package.json").version,
  appId: "com.fraviofii.ca-planner",
  productName: "CA Planner",
  copyright: "© 2026 Flavio de Castro Alves Filho",
  artifactName: "CA-Planner-${version}-${arch}.${ext}",
  directories: {
    output: "../../release",
    buildResources: "build",
  },
  // Se falta uma pasta, o electron-builder só avisa e gera um app sem servidor. Aqui, para.
  beforePack: () => {
    const missing = REQUIRED.filter((p) => !existsSync(path.resolve(__dirname, p)));
    if (missing.length) throw new Error(`Falta no build: ${missing.join(", ")}. Rode \`npm run build\` antes.`);
  },
  // O app não leva dependência nenhuma: o servidor vai inteiro em Resources.
  files: [
    "main.cjs",
    "preload.cjs",
    "window.cjs",
    "package.json",
    "!node_modules/**/*",
  ],
  extraResources: [
    {
      from: "../../apps/api/.next/standalone",
      to: "server",
      filter: [
        "**/*",
        "!.env*",
        "!**/.env*",
        "!node_modules",
      ]
    },
    {
      from: "../../apps/api/.next/standalone/node_modules",
      to: "server/node_modules",
      filter: [
        "**/*",
      ]
    },
    {
      from: "../../apps/web/out",
      to: "web",
      filter: [
        "**/*",
      ]
    },
    {
      from: "../../prisma/migrations",
      to: "migrations",
      filter: [
        "**/*",
      ]
    },
    {
      from: "../../scripts/migrate.cjs",
      to: "migrate.cjs",
    }
  ],
  mac: {
    target: [
      {
        target: "dmg",
        arch: [
          "arm64",
        ]
      },
    ],
    category: "public.app-category.finance",
    darkModeSupport: false,
  },
  dmg: {
    title: "CA Planner ${version}",
  },
  win: {
    target: [
      {
        target: "nsis",
        arch: [
          "x64",
        ]
      },
    ]
  },
  nsis: {
    artifactName: "CA-Planner-Setup-${version}-${arch}.${ext}",
  },
  linux: {
    target: [
      {
        target: "AppImage",
        arch: [
          "x64",
        ]
      },
    ],
    category: "Office;Finance",
  }
};
