"use server";

import { revalidatePath } from "next/cache";
import { exec, q1, tx } from "@/lib/db";
import { hashPassword, newToken, sha256 } from "@/lib/crypto";
import { audit, requireCtx } from "@/lib/server/auth";
import { back, s, uuidOrNull } from "@/lib/server/util";
import { isValidTz } from "@/lib/tz";
import { CATEGORY_LABELS } from "@/lib/isapi/events";

type Secret = { secret?: string; error?: string } | null;
const ROLES = ["admin", "operator", "viewer"];

export async function updateOrg(fd: FormData) {
  const ctx = await requireCtx("admin");
  if (!s(fd, "name") || !isValidTz(s(fd, "timezone"))) back("/parametres", "err", "Nom et fuseau horaire valides requis.");
  await exec("update organizations set name = $2, timezone = $3 where id = $1", [ctx.orgId, s(fd, "name"), s(fd, "timezone")]);
  await audit(ctx, "organisation.modification", s(fd, "name"));
  back("/parametres", "ok", "Organisation mise à jour.");
}

export async function saveSite(fd: FormData) {
  const ctx = await requireCtx("admin");
  const tz = s(fd, "timezone");
  if (!s(fd, "name") || (tz && !isValidTz(tz))) back("/parametres", "err", "Nom requis ; fuseau horaire invalide.");
  const id = uuidOrNull(s(fd, "id"));
  if (id) await exec("update sites set name = $3, address = $4, timezone = $5 where id = $1 and org_id = $2", [id, ctx.orgId, s(fd, "name"), s(fd, "address"), tz || null]);
  else await exec("insert into sites (org_id, name, address, timezone) values ($1, $2, $3, $4)", [ctx.orgId, s(fd, "name"), s(fd, "address"), tz || null]);
  back("/parametres", "ok", "Site enregistré.");
}

export async function deleteSite(fd: FormData) {
  const ctx = await requireCtx("admin");
  await exec("delete from sites where id = $1 and org_id = $2", [s(fd, "id"), ctx.orgId]);
  back("/parametres", "ok", "Site supprimé.");
}

/** Ajoute un utilisateur à l'organisation ; crée son compte s'il n'existe pas (mot de passe initial communiqué par l'administrateur). */
export async function addMember(fd: FormData) {
  const ctx = await requireCtx("admin");
  const email = s(fd, "email").toLowerCase();
  const role = ROLES.includes(s(fd, "role")) ? s(fd, "role") : "viewer";
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) back("/parametres", "err", "Adresse e-mail invalide.");
  let user = await q1<{ id: string }>("select id from users where lower(email) = $1", [email]);
  if (!user) {
    if (s(fd, "password").length < 8) back("/parametres", "err", "Nouveau compte : mot de passe initial de 8 caractères minimum.");
    user = await q1<{ id: string }>("insert into users (email, password_hash, full_name) values ($1, $2, $3) returning id", [email, hashPassword(s(fd, "password")), s(fd, "fullName")]);
  }
  await exec("insert into memberships (org_id, user_id, role) values ($1, $2, $3) on conflict (org_id, user_id) do update set role = excluded.role where memberships.role <> 'owner'", [ctx.orgId, user!.id, role]);
  await audit(ctx, "utilisateur.ajout", email, { role });
  back("/parametres", "ok", "Utilisateur ajouté.");
}

export async function removeMember(fd: FormData) {
  const ctx = await requireCtx("admin");
  const userId = s(fd, "userId");
  if (userId === ctx.userId) back("/parametres", "err", "Vous ne pouvez pas retirer votre propre accès.");
  await tx(async (c) => {
    await exec("delete from memberships where org_id = $1 and user_id = $2 and role <> 'owner'", [ctx.orgId, userId], c);
    await exec("delete from sessions where org_id = $1 and user_id = $2", [ctx.orgId, userId], c);
  });
  await audit(ctx, "utilisateur.retrait", userId);
  back("/parametres", "ok", "Accès retiré.");
}

export async function createApiKey(_: Secret, fd: FormData): Promise<Secret> {
  const ctx = await requireCtx("admin");
  if (!s(fd, "name")) return { error: "Le nom est requis." };
  const key = newToken("ak_");
  await exec("insert into api_keys (org_id, name, key_hash, key_prefix) values ($1, $2, $3, $4)", [ctx.orgId, s(fd, "name"), sha256(key), key.slice(0, 9)]);
  await audit(ctx, "api.cle_creee", s(fd, "name"));
  revalidatePath("/parametres/integrations");
  return { secret: key };
}

export async function deleteApiKey(fd: FormData) {
  const ctx = await requireCtx("admin");
  await exec("delete from api_keys where id = $1 and org_id = $2", [s(fd, "id"), ctx.orgId]);
  back("/parametres/integrations", "ok", "Clé révoquée.");
}

export async function createWebhook(_: Secret, fd: FormData): Promise<Secret> {
  const ctx = await requireCtx("admin");
  let url: URL;
  try { url = new URL(s(fd, "url")); } catch { return { error: "URL invalide." }; }
  if (!["https:", "http:"].includes(url.protocol)) return { error: "L'URL doit commencer par https://" };
  const secret = newToken("whsec_");
  const categories = fd.getAll("categories").map(String).filter((c) => c in CATEGORY_LABELS);
  await exec("insert into webhooks (org_id, url, secret, categories) values ($1, $2, $3, $4)", [ctx.orgId, url.toString(), secret, categories]);
  await audit(ctx, "webhook.ajout", url.host);
  revalidatePath("/parametres/integrations");
  return { secret };
}

export async function deleteWebhook(fd: FormData) {
  const ctx = await requireCtx("admin");
  await exec("delete from webhooks where id = $1 and org_id = $2", [s(fd, "id"), ctx.orgId]);
  back("/parametres/integrations", "ok", "Webhook supprimé.");
}

/** Installateur : crée l'organisation d'un client, rattachée au compte partenaire. */
export async function createClientOrg(fd: FormData) {
  const ctx = await requireCtx("admin");
  if (ctx.orgKind !== "partner") back("/partenaire", "err", "Réservé aux comptes installateur.");
  const name = s(fd, "name");
  const tz = isValidTz(s(fd, "timezone")) ? s(fd, "timezone") : ctx.tz;
  if (!name) back("/partenaire", "err", "Le nom du client est requis.");
  await tx(async (c) => {
    const o = await q1<{ id: string }>("insert into organizations (name, kind, parent_id, timezone) values ($1, 'company', $2, $3) returning id", [name, ctx.orgId, tz], c);
    await exec("insert into sites (org_id, name) values ($1, 'Site principal')", [o!.id], c);
    await exec("insert into departments (org_id, name) values ($1, $2)", [o!.id, name], c);
  });
  await audit(ctx, "client.ajout", name);
  back("/partenaire", "ok", `Client « ${name} » créé. Sélectionnez-le pour y ajouter ses appareils.`);
}
