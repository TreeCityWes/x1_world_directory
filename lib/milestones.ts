import { readLocal, writeLocal } from "@/lib/storage";

export const MILESTONES = {
  capture: { name: "First foothold", desc: "Capture a project in a scored run." },
  evolution: { name: "Beyond the blade", desc: "Choose your first evolution." },
  victory: { name: "World keeper", desc: "Capture the ecosystem and defeat its final boss." },
} as const;
export type MilestoneId = keyof typeof MILESTONES;
const KEY = "x1world_milestones_v1";
export function readMilestones(): MilestoneId[] {
  try {
    const ids: unknown = JSON.parse(readLocal(KEY) ?? "[]");
    return Array.isArray(ids) ? Object.keys(MILESTONES).filter(id => ids.includes(id)) as MilestoneId[] : [];
  } catch { return []; }
}
export function saveMilestones(ids: MilestoneId[]) { writeLocal(KEY, JSON.stringify(ids)); }
