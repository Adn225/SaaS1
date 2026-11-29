// Sessions par cookie httpOnly, contexte utilisateur/organisation, contrôle des rôles.
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { cache } from "react";
import { exec, q, q1, tx } from "../db.ts";
import { hashPassword, newToken, sha256, verifyPassword } from "../crypto.ts";

const COOKIE = "acx_session";
const SESSION_DAYS = 14;

export type Role = "owner" | "admin" | "operator" | "viewer";
const RANK: Record<Role, number> = { viewer: 1, operator: 2, admin: 3, owner: 4 };
export const ROLE_LABELS: Record<Role, string> = { owner: "Propriétaire", admin: "Administrateur", operator: "Opérateur", viewer: "Lecture seule" };

export type Ctx = {
  userId: string;
  email: string;
  fullName: string;
  orgId: string;
  orgName: string;
  orgKind: "company" | "partner";
  parentId: string | null;
  tz: string;
  role: Role;
  viaPartner: boolean;
};

export const getCtx = cache(async (): Promise<Ctx | null> => {
  const token = (await cookies()).get(COOKIE)?.value;
  if (!token) return null;
  const r = await q1(
    `select u.id as uid, u.email, u.full_name, o.id as oid, o.name, o.kind, o.parent_id, o.timezone,
            coalesce(m.role, pm.role) as role, (m.role is null) as via_partner
       from sessions s
       join users u on u.id = s.user_id
       join organizations o on o.id = s.org_id
       left join memberships m on m.org_id = o.id and m.user_id = u.id
       left join memberships pm on pm.org_id = o.parent_id and pm.user_id = u.id
      where s.token_hash = $1 and s.expires_at > now()`,
    [sha256(token)],
  );
  if (!r || !r.role) return null;
  return {
    userId: r.uid, email: r.email, fullName: r.full_name, orgId: r.oid, orgName: r.name, orgKind: r.kind,
    parentId: r.parent_id, tz: r.timezone, role: r.role, viaPartner: r.via_partner,
  };
});

export function can(ctx: Ctx, min: Role): boolean {
  return RANK[ctx.role] >= RANK[min];
}

/** À appeler en tête de chaque page / action : redirige vers la connexion si la session est absente. */
export async function requireCtx(min: Role = "viewer"): Promise<Ctx> {
  const ctx = await getCtx();
  if (!ctx) redirect("/connexion");
  if (!can(ctx, min)) throw new Error("Droits insuffisants pour cette action.");
  return ctx;
}

async function startSession(userId: string, orgId: string): Promise<void> {
  const token = newToken();
  const expires = new Date(Date.now() + SESSION_DAYS * 86_400_000);
  await exec("insert into sessions (token_hash, user_id, org_id, expires_at) values ($1, $2, $3, $4)", [sha256(token), userId, orgId, expires]);
  (await cookies()).set(COOKIE, token, {
    httpOnly: true, sameSite: "lax", secure: (process.env.APP_URL ?? "").startsWith("https://"), path: "/", expires,
  });
}

export async function signUp(input: { fullName: string; orgName: string; email: string; password: string; kind: "company" | "partner"; timezone: string }): Promise<string | null> {
  const email = input.email.trim().toLowerCase();
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return "Adresse e-mail invalide.";
  if (input.password.length < 8) return "Le mot de passe doit contenir au moins 8 caractères.";
  if (!input.orgName.trim()) return "Le nom de l'organisation est requis.";
  if (await q1("select 1 from users where lower(email) = $1", [email])) return "Un compte existe déjà avec cette adresse e-mail.";
  const { userId, orgId } = await tx(async (c) => {
    const u = await q1("insert into users (email, password_hash, full_name) values ($1, $2, $3) returning id", [email, hashPassword(input.password), input.fullName.trim()], c);
    const o = await q1("insert into organizations (name, kind, timezone) values ($1, $2, $3) returning id", [input.orgName.trim(), input.kind, input.timezone], c);
    await exec("insert into memberships (org_id, user_id, role) values ($1, $2, 'owner')", [o.id, u.id], c);
    await exec("insert into sites (org_id, name) values ($1, 'Site principal')", [o.id], c);
    await exec("insert into departments (org_id, name) values ($1, $2)", [o.id, input.orgName.trim()], c);
    return { userId: u.id as string, orgId: o.id as string };
  });
  await startSession(userId, orgId);
  return null;
}

export async function signIn(emailRaw: string, password: string): Promise<string | null> {
  const email = emailRaw.trim().toLowerCase();
  const recent = await q1("select count(*)::int as n from login_attempts where lower(email) = $1 and created_at > now() - interval '15 minutes'", [email]);
  if ((recent?.n ?? 0) >= 10) return "Trop de tentatives. Réessayez dans 15 minutes.";
  const user = await q1("select id, password_hash from users where lower(email) = $1", [email]);
  if (!user || !verifyPassword(password, user.password_hash)) {
    await exec("insert into login_attempts (email) values ($1)", [email]);
    return "E-mail ou mot de passe incorrect.";
  }
  const m = await q1("select org_id from memberships where user_id = $1 order by created_at limit 1", [user.id]);
  if (!m) return "Ce compte n'est rattaché à aucune organisation.";
  await exec("update users set last_login_at = now() where id = $1", [user.id]);
  await exec("delete from login_attempts where lower(email) = $1", [email]);
  await exec("delete from sessions where expires_at < now()");
  await startSession(user.id, m.org_id);
  return null;
}

export async function signOut(): Promise<void> {
  const jar = await cookies();
  const token = jar.get(COOKIE)?.value;
  if (token) await exec("delete from sessions where token_hash = $1", [sha256(token)]);
  jar.delete(COOKIE);
}

/** Organisations accessibles : appartenance directe + clients des organisations partenaires dont on est membre. */
export async function accessibleOrgs(userId: string): Promise<{ id: string; name: string; kind: string; parent_id: string | null }[]> {
  return q(
    `select distinct o.id, o.name, o.kind, o.parent_id
       from organizations o
       left join memberships m on m.org_id = o.id and m.user_id = $1
       left join memberships pm on pm.org_id = o.parent_id and pm.user_id = $1
      where m.user_id is not null or pm.user_id is not null
      order by o.name`,
    [userId],
  );
}

export async function switchOrg(orgId: string): Promise<void> {
  const ctx = await requireCtx();
  const orgs = await accessibleOrgs(ctx.userId);
  if (!orgs.some((o) => o.id === orgId)) throw new Error("Organisation inaccessible.");
  const token = (await cookies()).get(COOKIE)?.value;
  if (token) await exec("update sessions set org_id = $1 where token_hash = $2", [orgId, sha256(token)]);
}

export async function audit(ctx: Ctx, action: string, target = "", detail: Record<string, unknown> = {}): Promise<void> {
  await exec("insert into audit_logs (org_id, user_id, action, target, detail) values ($1, $2, $3, $4, $5)", [ctx.orgId, ctx.userId, action, target, JSON.stringify(detail)]);
}
