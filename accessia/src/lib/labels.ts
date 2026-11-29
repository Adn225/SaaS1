export const CONNECTION_LABELS: Record<string, string> = { direct: "Directe", gateway: "Passerelle", push_only: "Réception seule" };
export const TASK_STATUS_LABELS: Record<string, string> = { pending: "En attente", running: "En cours", done: "Terminé", failed: "Échec" };
export const DOOR_STATUS: Record<number, string> = { 1: "Veille", 2: "Maintenue ouverte", 3: "Maintenue fermée", 4: "Normal" };
export const WEEKDAYS = ["Lundi", "Mardi", "Mercredi", "Jeudi", "Vendredi", "Samedi", "Dimanche"];
export const WEEK_KEYS = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"] as const;
