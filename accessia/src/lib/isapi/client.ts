// Client ISAPI : HTTP + Digest, réponses JSON ou XML, erreurs normalisées (ResponseStatus).
import { buildAuthorization, parseChallenge, type DigestChallenge } from "./digest.ts";
import { parseXml, xmlGet, type XmlNode } from "./xml.ts";

export type IsapiTarget = {
  host: string;
  port?: number;
  https?: boolean;
  username: string;
  password: string;
};

export class IsapiError extends Error {
  httpStatus: number;
  statusCode?: number;
  subStatusCode?: string;
  constructor(message: string, httpStatus: number, statusCode?: number, subStatusCode?: string) {
    super(message);
    this.name = "IsapiError";
    this.httpStatus = httpStatus;
    this.statusCode = statusCode;
    this.subStatusCode = subStatusCode;
  }
}

export type IsapiResponse = { status: number; contentType: string; bytes: Buffer; text: string };

export type RequestOptions = {
  json?: unknown;
  xml?: string;
  body?: Buffer;
  contentType?: string;
  timeoutMs?: number;
};

export class IsapiClient {
  private base: string;
  private challenge: DigestChallenge | null = null;
  private nc = 0;
  private target: IsapiTarget;
  private defaultTimeout: number;

  constructor(target: IsapiTarget, defaultTimeoutMs = 15_000) {
    this.target = target;
    this.defaultTimeout = defaultTimeoutMs;
    const scheme = target.https ? "https" : "http";
    const port = target.port ?? (target.https ? 443 : 80);
    this.base = `${scheme}://${target.host}:${port}`;
  }

  private async send(method: string, path: string, opts: RequestOptions, auth?: string): Promise<Response> {
    const headers: Record<string, string> = { Accept: "*/*" };
    let body: BodyInit | undefined;
    if (opts.json !== undefined) { body = JSON.stringify(opts.json); headers["Content-Type"] = "application/json"; }
    else if (opts.xml !== undefined) { body = opts.xml; headers["Content-Type"] = "application/xml"; }
    else if (opts.body) { body = new Uint8Array(opts.body); headers["Content-Type"] = opts.contentType ?? "application/octet-stream"; }
    if (auth) headers.Authorization = auth;
    return fetch(this.base + path, {
      method, headers, body,
      signal: AbortSignal.timeout(opts.timeoutMs ?? this.defaultTimeout),
      redirect: "manual",
    });
  }

  private authHeader(method: string, path: string): string | undefined {
    if (!this.challenge) return undefined;
    return buildAuthorization({
      challenge: this.challenge, method, uri: path,
      username: this.target.username, password: this.target.password, nc: ++this.nc,
    });
  }

  /** Requête brute : gère le défi Digest (401) et un nonce expiré, sans interpréter le corps. */
  async raw(method: string, path: string, opts: RequestOptions = {}): Promise<IsapiResponse> {
    let res = await this.send(method, path, opts, this.authHeader(method, path));
    if (res.status === 401) {
      const challenge = parseChallenge(res.headers.get("www-authenticate"));
      await res.arrayBuffer().catch(() => {});
      if (!challenge) throw new IsapiError("Authentification refusée par l'appareil (Digest non proposé)", 401);
      this.challenge = challenge;
      this.nc = 0;
      res = await this.send(method, path, opts, this.authHeader(method, path));
      if (res.status === 401) {
        await res.arrayBuffer().catch(() => {});
        this.challenge = null;
        throw new IsapiError("Identifiant ou mot de passe de l'appareil incorrect", 401);
      }
    }
    const bytes = Buffer.from(await res.arrayBuffer());
    const contentType = (res.headers.get("content-type") ?? "").toLowerCase();
    const isText = !/^(image|video|audio|application\/octet-stream)/.test(contentType);
    return { status: res.status, contentType, bytes, text: isText ? bytes.toString("utf8") : "" };
  }

  /** Requête avec contrôle d'erreur ISAPI. */
  async request(method: string, path: string, opts: RequestOptions = {}): Promise<IsapiResponse> {
    const res = await this.raw(method, path, opts);
    const status = parseStatus(res);
    if (res.status >= 400 || (status && status.statusCode > 1)) {
      const detail = status ? [status.statusString, status.subStatusCode, status.errorMsg].filter(Boolean).join(" · ") : res.text.slice(0, 200);
      throw new IsapiError(`${method} ${path.split("?")[0]} → HTTP ${res.status}${detail ? ` (${detail})` : ""}`, res.status, status?.statusCode, status?.subStatusCode);
    }
    return res;
  }

  async json<T = any>(method: string, path: string, opts: RequestOptions = {}): Promise<T> {
    const res = await this.request(method, path, opts);
    try { return JSON.parse(res.text) as T; }
    catch { throw new IsapiError(`Réponse JSON invalide pour ${path.split("?")[0]}`, res.status); }
  }

  async xml(method: string, path: string, opts: RequestOptions = {}): Promise<Record<string, XmlNode>> {
    const res = await this.request(method, path, opts);
    return parseXml(res.text);
  }
}

type Status = { statusCode: number; statusString?: string; subStatusCode?: string; errorMsg?: string };

/** Extrait un ResponseStatus (JSON ou XML) s'il est présent dans la réponse. */
function parseStatus(res: IsapiResponse): Status | null {
  const t = res.text.trimStart();
  if (!t) return null;
  if (t.startsWith("{")) {
    try {
      const j = JSON.parse(t);
      if (j && typeof j === "object" && "statusCode" in j) {
        return { statusCode: Number(j.statusCode), statusString: j.statusString, subStatusCode: j.subStatusCode, errorMsg: j.errorMsg };
      }
    } catch { /* corps non JSON */ }
    return null;
  }
  if (t.includes("<ResponseStatus")) {
    const doc = parseXml(t);
    const code = xmlGet(doc, "ResponseStatus.statusCode");
    if (code !== undefined) {
      return {
        statusCode: Number(code),
        statusString: xmlGet(doc, "ResponseStatus.statusString"),
        subStatusCode: xmlGet(doc, "ResponseStatus.subStatusCode"),
        errorMsg: xmlGet(doc, "ResponseStatus.description"),
      };
    }
  }
  return null;
}
