// Authentification HTTP Digest (RFC 7616) — exigée par l'ISAPI des terminaux Hikvision.
import { createHash, randomBytes } from "node:crypto";

export type DigestChallenge = {
  realm: string;
  nonce: string;
  qop?: string;
  opaque?: string;
  algorithm?: string;
};

export function parseChallenge(header: string | null): DigestChallenge | null {
  if (!header) return null;
  // Un appareil peut proposer plusieurs schémas ; on isole la partie Digest.
  const idx = header.toLowerCase().indexOf("digest ");
  if (idx < 0) return null;
  const params: Record<string, string> = {};
  const re = /([a-zA-Z]+)\s*=\s*(?:"([^"]*)"|([^,\s]+))/g;
  let m: RegExpExecArray | null;
  const body = header.slice(idx + 7);
  while ((m = re.exec(body))) {
    const key = m[1].toLowerCase();
    if (!(key in params)) params[key] = m[2] ?? m[3] ?? "";
  }
  if (!params.realm || !params.nonce) return null;
  return { realm: params.realm, nonce: params.nonce, qop: params.qop, opaque: params.opaque, algorithm: params.algorithm };
}

function hash(algorithm: string | undefined, value: string): string {
  const algo = (algorithm ?? "MD5").toUpperCase().startsWith("SHA-256") ? "sha256" : "md5";
  return createHash(algo).update(value).digest("hex");
}

export function buildAuthorization(opts: {
  challenge: DigestChallenge;
  method: string;
  uri: string;
  username: string;
  password: string;
  nc: number;
  cnonce?: string;
}): string {
  const { challenge: c, method, uri, username, password } = opts;
  const cnonce = opts.cnonce ?? randomBytes(8).toString("hex");
  const nc = opts.nc.toString(16).padStart(8, "0");
  let ha1 = hash(c.algorithm, `${username}:${c.realm}:${password}`);
  if ((c.algorithm ?? "").toLowerCase().endsWith("-sess")) ha1 = hash(c.algorithm, `${ha1}:${c.nonce}:${cnonce}`);
  const ha2 = hash(c.algorithm, `${method.toUpperCase()}:${uri}`);
  const qop = c.qop?.split(",").map((s) => s.trim()).find((s) => s === "auth");
  const response = qop
    ? hash(c.algorithm, `${ha1}:${c.nonce}:${nc}:${cnonce}:${qop}:${ha2}`)
    : hash(c.algorithm, `${ha1}:${c.nonce}:${ha2}`);
  const parts = [
    `username="${username}"`, `realm="${c.realm}"`, `nonce="${c.nonce}"`, `uri="${uri}"`, `response="${response}"`,
  ];
  if (c.algorithm) parts.push(`algorithm=${c.algorithm}`);
  if (c.opaque) parts.push(`opaque="${c.opaque}"`);
  if (qop) parts.push(`qop=${qop}`, `nc=${nc}`, `cnonce="${cnonce}"`);
  return `Digest ${parts.join(", ")}`;
}

/** Vérifie un en-tête Authorization Digest (utilisé par le simulateur d'appareil et les tests). */
export function verifyAuthorization(header: string | undefined, method: string, username: string, password: string): boolean {
  if (!header?.toLowerCase().startsWith("digest ")) return false;
  const p: Record<string, string> = {};
  const re = /([a-zA-Z]+)\s*=\s*(?:"([^"]*)"|([^,\s]+))/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(header.slice(7)))) p[m[1].toLowerCase()] = m[2] ?? m[3] ?? "";
  if (p.username !== username) return false;
  const ha1 = hash(p.algorithm, `${username}:${p.realm}:${password}`);
  const ha2 = hash(p.algorithm, `${method.toUpperCase()}:${p.uri}`);
  const expected = p.qop
    ? hash(p.algorithm, `${ha1}:${p.nonce}:${p.nc}:${p.cnonce}:${p.qop}:${ha2}`)
    : hash(p.algorithm, `${ha1}:${p.nonce}:${ha2}`);
  return expected === p.response;
}
