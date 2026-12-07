import { track } from "./analytics";
import { jsonBody, type Profile } from "./shared";
import { invalidateReadingSnapshots } from "./reading-cache";

export type PlanMutationResult =
  | { ok: true }
  | { ok: false; status: number; error: string };

export async function readPlanProfile(): Promise<Profile> {
  const response = await fetch("/api/profile", { cache: "no-store" });
  if (!response.ok) throw new Error("profile");
  return response.json() as Promise<Profile>;
}

async function resultFor(
  response: Response,
  fallback: string,
  event: "plan_switched" | "plan_restarted",
  planId: string,
): Promise<PlanMutationResult> {
  const data = await jsonBody<{ error?: string }>(response);
  if (!response.ok) return { ok: false, status: response.status, error: data.error ?? fallback };
  track(event, { plan: planId });
  await invalidateReadingSnapshots(true).catch(() => undefined);
  return { ok: true };
}

/** The sole client implementation of the active-plan CAS request. */
export async function requestPlanSwitch(profile: Profile, planId: string): Promise<PlanMutationResult> {
  const response = await fetch("/api/profile/plan", {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      planId,
      expectedPlanId: profile.plan?.id ?? null,
      revision: profile.planRevision,
    }),
  });
  return resultFor(response, "The plan could not be changed.", "plan_switched", planId);
}

export async function requestPlanRestart(
  profile: Profile,
  planId: string,
  requestId: string,
): Promise<PlanMutationResult> {
  const response = await fetch("/api/profile/plan/restart", {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ planId, revision: profile.planRevision, requestId }),
  });
  return resultFor(response, "The plan could not be restarted.", "plan_restarted", planId);
}
