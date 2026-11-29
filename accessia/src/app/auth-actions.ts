"use server";

import { redirect } from "next/navigation";
import { accessibleOrgs, requireCtx, signIn, signOut, signUp, switchOrg } from "@/lib/server/auth";
import { isValidTz } from "@/lib/tz";

export async function signUpAction(_: string | null, fd: FormData): Promise<string | null> {
  const tz = String(fd.get("timezone") ?? "");
  const err = await signUp({
    fullName: String(fd.get("fullName") ?? ""),
    orgName: String(fd.get("orgName") ?? ""),
    email: String(fd.get("email") ?? ""),
    password: String(fd.get("password") ?? ""),
    kind: fd.get("kind") === "partner" ? "partner" : "company",
    timezone: isValidTz(tz) ? tz : "Africa/Abidjan",
  });
  if (err) return err;
  redirect("/tableau-de-bord");
}

export async function signInAction(_: string | null, fd: FormData): Promise<string | null> {
  const err = await signIn(String(fd.get("email") ?? ""), String(fd.get("password") ?? ""));
  if (err) return err;
  redirect("/tableau-de-bord");
}

export async function signOutAction(): Promise<void> {
  await signOut();
  redirect("/connexion");
}

export async function switchOrgAction(fd: FormData): Promise<void> {
  const ctx = await requireCtx();
  const orgId = String(fd.get("orgId") ?? "");
  await switchOrg(orgId);
  const target = (await accessibleOrgs(ctx.userId)).find((o) => o.id === orgId);
  redirect(target?.kind === "partner" ? "/partenaire" : "/tableau-de-bord");
}
