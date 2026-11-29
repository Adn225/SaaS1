"use client";

import { useRef, useState } from "react";
import { Submit } from "@/components/client";

type Opt = { id: string; name: string };
type Person = Record<string, any>;

/** Réduit la photo dans le navigateur (JPEG ≤ 480×640) : les terminaux refusent les images lourdes. */
function PhotoInput({ current }: { current?: string | null }) {
  const input = useRef<HTMLInputElement>(null);
  const [preview, setPreview] = useState<string | null>(current ?? null);
  async function onPick(file: File | undefined) {
    if (!file || !input.current) return;
    const img = await createImageBitmap(file);
    const scale = Math.min(1, 480 / img.width, 640 / img.height);
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(img.width * scale);
    canvas.height = Math.round(img.height * scale);
    canvas.getContext("2d")!.drawImage(img, 0, 0, canvas.width, canvas.height);
    const blob: Blob = await new Promise((r) => canvas.toBlob((b) => r(b!), "image/jpeg", 0.85));
    const dt = new DataTransfer();
    dt.items.add(new File([blob], "photo.jpg", { type: "image/jpeg" }));
    input.current.files = dt.files;
    setPreview(URL.createObjectURL(blob));
  }
  return (
    <div className="flex items-center gap-4">
      {preview
        // eslint-disable-next-line @next/next/no-img-element
        ? <img src={preview} alt="Photo" className="h-20 w-16 rounded-lg object-cover ring-1 ring-slate-200" />
        : <div className="grid h-20 w-16 place-items-center rounded-lg bg-slate-100 text-xs text-slate-400">Photo</div>}
      <div>
        <input ref={input} type="file" name="photo" className="hidden" tabIndex={-1} />
        <label className="btn-secondary btn-sm cursor-pointer">Choisir une photo
          <input type="file" accept="image/jpeg,image/png" className="sr-only" onChange={(e) => onPick(e.target.files?.[0])} />
        </label>
        <p className="mt-1 text-xs text-slate-500">Visage de face, bien éclairé. Sert aussi à la reconnaissance faciale.</p>
      </div>
    </div>
  );
}

export function PersonForm({ action, departments, levels, person, validFrom, validTo }: {
  action: (fd: FormData) => Promise<void>; departments: Opt[]; levels?: Opt[]; person?: Person; validFrom: string; validTo: string;
}) {
  return (
    <form action={action} className="space-y-5">
      {person && <input type="hidden" name="id" value={person.id} />}
      <PhotoInput current={person?.photo_blob_id ? `/api/blobs/${person.photo_blob_id}` : null} />
      <div className="grid gap-4 sm:grid-cols-2">
        <label className="block"><span className="label">Prénom</span><input name="firstName" className="input" defaultValue={person?.first_name} /></label>
        <label className="block"><span className="label">Nom</span><input name="lastName" className="input" required defaultValue={person?.last_name} /></label>
        <label className="block"><span className="label">Matricule</span><input name="employeeNo" className="input" defaultValue={person?.employee_no} placeholder={person ? "" : "Automatique si vide"} maxLength={32} /></label>
        <label className="block"><span className="label">Département</span>
          <select name="departmentId" className="input" defaultValue={person?.department_id ?? ""}><option value="">—</option>{departments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</select>
        </label>
        <label className="block"><span className="label">Poste</span><input name="position" className="input" defaultValue={person?.position} /></label>
        <label className="block"><span className="label">Genre</span>
          <select name="gender" className="input" defaultValue={person?.gender ?? ""}><option value="">Non précisé</option><option value="female">Femme</option><option value="male">Homme</option></select>
        </label>
        <label className="block"><span className="label">E-mail</span><input name="email" type="email" className="input" defaultValue={person?.email} /></label>
        <label className="block"><span className="label">Téléphone</span><input name="phone" className="input" defaultValue={person?.phone} /></label>
        <label className="block"><span className="label">Accès valable du</span><input name="validFrom" type="date" className="input" defaultValue={validFrom} /></label>
        <label className="block"><span className="label">au</span><input name="validTo" type="date" className="input" defaultValue={validTo} max="2037-12-31" /></label>
        <label className="block"><span className="label">Type</span>
          <select name="userType" className="input" defaultValue={person?.user_type ?? "normal"}><option value="normal">Personnel</option><option value="visitor">Visiteur</option><option value="blocklist">Liste noire</option></select>
        </label>
        <label className="block"><span className="label">Code PIN (4 à 8 chiffres)</span><input name="pin" className="input" inputMode="numeric" pattern="\d{4,8}" defaultValue={person?.pin ?? ""} autoComplete="off" /></label>
        <label className="block"><span className="label">Date d'embauche</span><input name="hiredOn" type="date" className="input" defaultValue={person?.hired_on ?? ""} /></label>
        {!person && <label className="block"><span className="label">N° de carte (facultatif)</span><input name="cardNo" className="input" /></label>}
      </div>
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="isDeviceAdmin" defaultChecked={person?.is_device_admin} /> Administrateur local des terminaux (accès au menu de l'appareil)</label>
      {!person && levels && levels.length > 0 && (
        <fieldset><legend className="label">Niveaux d'accès</legend>
          <div className="flex flex-wrap gap-x-5 gap-y-2">{levels.map((l) => <label key={l.id} className="flex items-center gap-2 text-sm"><input type="checkbox" name="levels" value={l.id} /> {l.name}</label>)}</div>
        </fieldset>
      )}
      <label className="block"><span className="label">Notes</span><textarea name="notes" rows={2} className="input" defaultValue={person?.notes} /></label>
      <Submit>{person ? "Enregistrer" : "Créer la personne"}</Submit>
    </form>
  );
}

/** Enrôlement à distance sur un terminal : choix de l'appareil et du doigt. */
export function EnrollPanel({ personId, devices, action }: { personId: string; devices: Opt[]; action: (args: Record<string, string>) => Promise<{ ok: boolean; message: string }> }) {
  const [deviceId, setDeviceId] = useState(devices[0]?.id ?? "");
  const [fingerNo, setFingerNo] = useState("1");
  const [busy, setBusy] = useState<string | null>(null);
  const [result, setResult] = useState<{ ok: boolean; message: string } | null>(null);
  if (devices.length === 0) return <p className="text-xs text-slate-500">Ajoutez un terminal pilotable pour enrôler une empreinte ou lire une carte à distance.</p>;
  const run = async (type: string) => {
    setBusy(type); setResult(null);
    setResult(await action({ personId, deviceId, fingerNo, type }));
    setBusy(null);
  };
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap gap-2">
        <select value={deviceId} onChange={(e) => setDeviceId(e.target.value)} className="input min-w-40 flex-1" aria-label="Appareil d'enrôlement">{devices.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</select>
        <select value={fingerNo} onChange={(e) => setFingerNo(e.target.value)} className="input w-28" aria-label="Doigt">{Array.from({ length: 10 }, (_, i) => <option key={i} value={i + 1}>Doigt {i + 1}</option>)}</select>
      </div>
      <div className="flex flex-wrap gap-2">
        <button type="button" className="btn-secondary btn-sm" disabled={!!busy} onClick={() => run("fingerprint")}>{busy === "fingerprint" ? "Posez le doigt sur le lecteur…" : "Capturer une empreinte"}</button>
        <button type="button" className="btn-secondary btn-sm" disabled={!!busy} onClick={() => run("card")}>{busy === "card" ? "Présentez la carte…" : "Lire une carte"}</button>
      </div>
      {result && <p role="status" className={`text-xs ${result.ok ? "text-emerald-700" : "text-red-700"}`}>{result.message}</p>}
    </div>
  );
}
