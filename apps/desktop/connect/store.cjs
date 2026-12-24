/** O que o Connect guarda no computador: o endereço e, cifrada pelo sistema, a sessão. */
const fs = require("node:fs");
const path = require("node:path");

/** @param {{ encrypt(text: string): Buffer, decrypt(data: Buffer): string } | null} vault null = sem cofre do sistema */
function createStore(dir, vault) {
  const config = path.join(dir, "connect.json");
  const secret = path.join(dir, "session");

  const write = (file, data) => {
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(`${file}.tmp`, data, { mode: 0o600 });
    fs.renameSync(`${file}.tmp`, file);
  };

  return {
    load() {
      let server = null;
      let session = null;
      try {
        server = JSON.parse(fs.readFileSync(config, "utf8")).server ?? null;
        const saved = vault ? JSON.parse(vault.decrypt(fs.readFileSync(secret))) : null;
        if (saved?.server === server) session = saved.session; // a sessão vale só para o servidor dela
      } catch {
        /* primeira vez, ou o cofre do sistema mudou: entra de novo */
      }
      return { server, session };
    },
    save({ server, session }) {
      write(config, JSON.stringify({ server }));
      // Sem cofre a sessão fica só na memória, até fechar o app.
      if (session && vault) write(secret, vault.encrypt(JSON.stringify({ server, session })));
      else fs.rmSync(secret, { force: true });
    },
  };
}

module.exports = { createStore };
