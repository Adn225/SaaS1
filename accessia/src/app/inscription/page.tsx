import { redirect } from "next/navigation";
import { getCtx } from "@/lib/server/auth";
import { signUpAction } from "../auth-actions";
import { AuthForm, AuthShell } from "../auth-form";

export const metadata = { title: "Créer un compte" };

export default async function Page() {
  if (await getCtx()) redirect("/tableau-de-bord");
  return <AuthShell title="Créer un compte"><AuthForm mode="signup" action={signUpAction} /></AuthShell>;
}
