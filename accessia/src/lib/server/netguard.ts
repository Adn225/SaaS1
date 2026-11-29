// Garde anti-SSRF : en mode multi-locataire, le cloud ne doit jamais appeler une adresse interne
// (boucle locale, réseau privé, métadonnées cloud) fournie par un utilisateur.
// Les appareils en réseau privé passent par la passerelle ; ALLOW_PRIVATE_HOSTS=true lève la garde en auto-hébergement.
import { lookup } from "node:dns/promises";
import { isIP } from "node:net";

function isPrivateV4(ip: string): boolean {
  const [a, b] = ip.split(".").map(Number);
  return a === 0 || a === 10 || a === 127 || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 198 && (b === 18 || b === 19)) || a >= 224;
}

export function isPrivateAddress(ip: string): boolean {
  if (isIP(ip) === 4) return isPrivateV4(ip);
  const v6 = ip.toLowerCase();
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(v6);
  if (mapped) return isPrivateV4(mapped[1]);
  return v6 === "::" || v6 === "::1" || /^f[cd]/.test(v6) || /^fe[89ab]/.test(v6) || v6.startsWith("ff");
}

export async function assertPublicHost(host: string): Promise<void> {
  if (process.env.ALLOW_PRIVATE_HOSTS === "true") return;
  const addresses = isIP(host) ? [host] : (await lookup(host, { all: true })).map((a) => a.address);
  if (addresses.length === 0 || addresses.some(isPrivateAddress)) {
    throw new Error(`Adresse privée ou locale refusée (${host}) : pour un appareil en réseau local, utilisez une passerelle.`);
  }
}
