// Exécution d'une commande d'appareil. Code partagé par le cloud (connexion directe) et la passerelle sur site.
import { IsapiClient, type IsapiTarget } from "./client.ts";
import * as op from "./operations.ts";

export type TaskKind =
  | "probe" | "configure_listener" | "sync_person" | "delete_person" | "sync_schedule" | "door_control"
  | "capture_fingerprint" | "capture_card" | "pull_events" | "pull_persons" | "set_time" | "reboot";

export type SyncPersonPayload = {
  personId: string;
  hash: string;
  user: op.UserSpec;
  cards: string[];
  fingerprints: op.FingerSpec[];
  faceBlobId?: string | null;
  faceBase64?: string | null;   // renseigné par le serveur au moment de l'envoi
};

export const TASK_LABELS: Record<TaskKind, string> = {
  probe: "Lecture de l'état",
  configure_listener: "Configuration de l'envoi d'événements",
  sync_person: "Synchronisation d'une personne",
  delete_person: "Retrait d'une personne",
  sync_schedule: "Synchronisation d'un planning",
  door_control: "Commande de porte",
  capture_fingerprint: "Capture d'empreinte",
  capture_card: "Lecture de carte",
  pull_events: "Rattrapage des événements",
  pull_persons: "Import des personnes",
  set_time: "Mise à l'heure",
  reboot: "Redémarrage",
};

export async function executeTask(target: IsapiTarget, kind: TaskKind, payload: any): Promise<Record<string, unknown>> {
  const c = new IsapiClient(target);
  switch (kind) {
    case "probe": {
      const info = await op.getDeviceInfo(c);
      const capabilities = await op.getCapabilities(c);
      let workStatus: op.WorkStatus = {};
      try { workStatus = await op.getWorkStatus(c); } catch { /* non pris en charge par certains modèles */ }
      const doorCount = Math.max(workStatus.doorLockStatus?.length ?? 0, workStatus.doorStatus?.length ?? 0, 1);
      return { info, capabilities, workStatus, doorCount };
    }
    case "configure_listener":
      await op.configureListener(c, payload);
      return {};
    case "sync_person": {
      const p = payload as SyncPersonPayload;
      await op.upsertUser(c, p.user);
      await op.syncCards(c, p.user.employeeNo, p.cards);
      await op.syncFingerprints(c, p.user.employeeNo, p.fingerprints);
      if (p.faceBase64) await op.setFace(c, p.user.employeeNo, Buffer.from(p.faceBase64, "base64"));
      else await op.deleteFace(c, p.user.employeeNo);
      return {};
    }
    case "delete_person":
      await op.deleteUsers(c, [payload.employeeNo]);
      return {};
    case "sync_schedule":
      await op.setSchedule(c, payload.templateNo, payload.name, payload.week);
      return {};
    case "door_control":
      await op.controlDoor(c, payload.doorNo, payload.cmd);
      return {};
    case "capture_fingerprint":
      return await op.captureFingerprint(c, payload.fingerNo);
    case "capture_card":
      return await op.captureCard(c);
    case "pull_events":
      return { events: await op.searchEvents(c, payload.startTime, payload.endTime) };
    case "pull_persons":
      return { persons: await op.listUsers(c) };
    case "set_time":
      await op.setTime(c, payload.localTime, payload.offsetMin);
      return {};
    case "reboot":
      await op.reboot(c);
      return {};
    default:
      throw new Error(`Commande inconnue : ${kind}`);
  }
}
