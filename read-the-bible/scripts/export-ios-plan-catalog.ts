import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { PLAN_CATALOG } from "../src/plan";

const plans = PLAN_CATALOG.map((plan) => ({
  ...plan,
  state: "new",
  day: null,
  completedOn: null,
  kind: plan.kind,
  totalDays: plan.kind === "finite" ? plan.totalDays : null,
  tracks: plan.tracks.map((track) => ({
    id: track.id,
    name: track.name,
    kind: track.kind,
    summary: track.summary,
    length: track.entries.length,
    legacyListId: "legacyListId" in track ? track.legacyListId : null,
    entries: track.entries.map((entry) => entry.chapters),
  })),
}));

const destination = fileURLToPath(new URL("../ios/ReadTheBible/Resources/plan-catalog.json", import.meta.url));
writeFileSync(destination, `${JSON.stringify(plans)}\n`);
