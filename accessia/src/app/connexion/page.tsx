import { redirect } from "next/navigation";
import { getCtx } from "@/lib/server/auth";
import { signInAction } from "../auth-actions";
import { AuthForm, AuthShell } from "../auth-form";

export const metadata = { title: "Connexion" };

export default async function Page() {
  if (await getCtx()) redirect("/tableau-de-bord");
  return <AuthShell title="Connexion"><AuthForm mode="signin" action={signInAction} /></AuthShell>;
}
