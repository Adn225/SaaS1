import { Tabs } from "@/components/ui";

export function PresenceTabs({ current }: { current: string }) {
  return <Tabs current={current} items={[
    { href: "/presence", label: "Journée" }, { href: "/presence/synthese", label: "Synthèse" }, { href: "/presence/horaires", label: "Horaires" },
    { href: "/presence/equipes", label: "Plannings de travail" }, { href: "/presence/calendrier", label: "Congés et corrections" },
  ]} />;
}

export const STATUS_TONE: Record<string, "green" | "amber" | "red" | "blue" | "slate" | "violet"> = {
  normal: "green", late: "amber", early: "amber", late_early: "amber", absent: "red", incomplete: "red", in_progress: "blue",
  leave: "violet", holiday: "violet", rest: "slate", unscheduled: "slate",
};
