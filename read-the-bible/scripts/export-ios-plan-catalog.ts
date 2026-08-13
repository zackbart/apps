import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { PLAN_CATALOG } from "../src/plan";

const plans = PLAN_CATALOG.map((plan) => ({
  id: plan.id,
  kind: plan.kind,
  totalDays: plan.kind === "finite" ? plan.totalDays : null,
  tracks: plan.tracks.map((track) => ({
    id: track.id,
    name: track.name,
    kind: track.kind,
    legacyListId: "legacyListId" in track ? track.legacyListId : null,
    entries: track.entries.map((entry) => entry.chapters),
  })),
}));

const destination = fileURLToPath(new URL("../deprecated/ios/ReadTheBible/Resources/plan-catalog.json", import.meta.url));
writeFileSync(destination, `${JSON.stringify(plans)}\n`);
