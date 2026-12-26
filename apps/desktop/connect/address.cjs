/** O endereço do servidor: o que a pessoa digitou, e se é seguro mandar a senha para lá. */
const { isIP } = require("node:net");

class ConnectError extends Error {}

/** 10.x, 192.168.x, a própria máquina, VPN (inclusive a faixa do Tailscale), IPv6 local. */
function isPrivateIp(ip) {
  const v4 = ip.replace(/^::ffff:/i, "");
  if (isIP(v4) === 4) {
    const [a, b] = v4.split(".").map(Number);
    return a === 10 || a === 127 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 169 && b === 254) || (a === 100 && b >= 64 && b <= 127);
  }
  return ip === "::1" || /^f[cd]/i.test(ip) || /^fe[89ab]/i.test(ip);
}

const bareHost = (url) => url.hostname.replace(/^\[|\]$/g, "");

/** "192.168.0.10:3000" → "http://192.168.0.10:3000"; "f.exemplo.com" → "https://f.exemplo.com". */
function parseAddress(input) {
  const text = String(input ?? "").trim();
  let url;
  try {
    if (/^[a-z][a-z0-9+.-]*:\/\//i.test(text)) url = new URL(text);
    else {
      url = new URL(`https://${text}`);
      if (url.hostname === "localhost" || isPrivateIp(bareHost(url))) url = new URL(`http://${text}`);
    }
  } catch {
    throw new ConnectError("Endereço inválido. Use algo como https://financas.exemplo.com ou 192.168.0.10:3000.");
  }
  if (!["http:", "https:"].includes(url.protocol) || url.username || url.password || !url.hostname) {
    throw new ConnectError("Endereço inválido. Use algo como https://financas.exemplo.com ou 192.168.0.10:3000.");
  }
  return url.origin; // o caminho, se vier colado da barra do navegador, não interessa
}

/** Sem https a senha viaja aberta: só para a rede de casa ou a VPN, e com a pessoa sabendo. */
async function checkHttp(origin, lookup) {
  const url = new URL(origin);
  if (url.protocol === "https:") return;
  const host = bareHost(url);
  let addresses = [host];
  if (!isIP(host)) {
    try {
      addresses = (await lookup(host, { all: true })).map((a) => a.address);
    } catch {
      throw new ConnectError(`Não encontrei ${host}. Confira o endereço e se a VPN está ligada.`);
    }
  }
  if (!addresses.length || !addresses.every(isPrivateIp)) {
    throw new ConnectError("Este endereço é da internet e não usa https: sua senha ou chave poderia ser lida no caminho. Peça o endereço https a quem cuida do servidor.");
  }
}

module.exports = { ConnectError, parseAddress, checkHttp, isPrivateIp };
