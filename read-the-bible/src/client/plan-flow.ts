import { createSheet } from "./sheet";
import { escapeHtml, jsonBody, PLAN_CHANGED_EVENT, type Bootstrap, type CatalogPlan, type Profile } from "./shared";
import { invalidateReadingSnapshots } from "./reading-cache";

type Source = "plan" | "onboarding" | "about";
type View = ({ name: "catalog" } | { name: "detail" | "confirm"; planId: string }) & {
  scroll?: number;
  restoreFocus?: string;
};
const eventName = "read-the-bible:open-plan-flow";

let profile: Profile | null = null;
let stack: View[] = [{ name: "catalog" }];
let busy = false;
let controller: ReturnType<typeof createSheet>;
let historyDepth = 0;
let unwinding = false;
let reconcilingStaleHistory = false;
type OnboardingCallbacks = { continue: () => void; skip: () => void; abandon: () => void };
type OnboardingOptions = { progress: number };
type OnboardingReturn = { scroll: number; restoreFocus: string };
let onboarding: OnboardingCallbacks | null = null;
let onboardingReturn: OnboardingReturn | null = null;
let onboardingClosing = false;
const finishOnboarding = (answer: "continue" | "skip", planId?: string): void => {
  const callbacks = onboarding;
  const catalog = stack.find((view) => view.name === "catalog");
  const body = root()?.querySelector<HTMLElement>("[data-sheet-body]");
  if (answer === "continue") onboardingReturn = {
    scroll: catalog?.scroll ?? body?.scrollTop ?? 0,
    restoreFocus: planId ? `[data-plan-card="${CSS.escape(planId)}"]` : "[data-plan-default]",
  };
  onboardingClosing = true;
  controller?.close();
  onboarding = null;
  callbacks?.[answer]();
};

const root = (): HTMLElement | null => document.getElementById("plan-flow");
const selected = (id: string): CatalogPlan | undefined => profile?.planStates.find((plan) => plan.id === id);
const badge = (plan: CatalogPlan): string => plan.state === "active" ? "Current" : plan.state === "paused" ? `Paused · day ${plan.day}` : plan.state === "finished" ? "Finished" : "";

type PlanCardScope = { querySelectorAll<E extends Element = Element>(selectors: string): NodeListOf<E> };

export function decoratePlanCards(scope: PlanCardScope, nextProfile: Profile): void {
  scope.querySelectorAll<HTMLElement>("[data-plan-card]").forEach((card) => {
    const plan = nextProfile.planStates.find((candidate) => candidate.id === card.dataset.planCard);
    if (!plan) { card.hidden = true; return; }
    const mark = card.querySelector<HTMLElement>("[data-plan-badge]");
    if (mark) { mark.textContent = badge(plan); mark.hidden = !mark.textContent; }
    if (plan.state === "active") card.setAttribute("aria-current", "true");
    else card.removeAttribute("aria-current");
  });
}

export async function hydratePlanCards(scope: PlanCardScope): Promise<void> {
  await refresh();
  if (profile) decoratePlanCards(scope, profile);
}

async function refresh(): Promise<void> {
  const response = await fetch("/api/profile", { cache: "no-store" });
  if (!response.ok) throw new Error("profile");
  profile = await response.json() as Profile;
}

function show(view: View): void {
  const host = root(); if (!host || !profile) return;
  host.querySelectorAll<HTMLElement>("[data-plan-view]").forEach((node) => { node.hidden = node.dataset.planView !== view.name; });
  if (view.name === "catalog") {
    decoratePlanCards(host, profile);
    return;
  }
  const plan = selected(view.planId); if (!plan) return;
  const target = host.querySelector<HTMLElement>(`[data-plan-view="${view.name}"]`)!;
  if (view.name === "detail") {
    const tracks = plan.kind === "repeat" ? `<div class="plan-detail-block"><span class="sheet-block-label">The lists</span>${plan.tracks.map((track) => `<details class="plan-track"><summary><span><strong>${escapeHtml(track.name)}</strong><small>${escapeHtml(track.summary)}</small></span><span>${track.length} days</span></summary><p>${track.length} chapters, then this list begins again.</p></details>`).join("")}</div>` : `<div class="plan-detail-block"><span class="sheet-block-label">When it ends</span><p>Day ${plan.totalDays} is the last reading. After the completion note, daily delivery pauses until you choose another plan.</p></div>`;
    const action = plan.state === "active" ? "You’re reading this" : plan.state === "paused" ? `Resume at day ${plan.day}` : plan.state === "finished" ? "Finished" : `Read ${escapeHtml(plan.shortName)}`;
    const source = plan.attribution ? `<p class="plan-source">${plan.source ? `<a href="${escapeHtml(plan.source)}" target="_blank" rel="noopener noreferrer">${escapeHtml(plan.attribution)}’s original guide ↗</a>` : escapeHtml(plan.attribution)}</p>` : "";
    target.innerHTML = `<button class="plan-flow-back text-button" type="button" data-plan-back>← Back</button><p class="sheet-eyebrow">Reading plan</p><h2 tabindex="-1" data-plan-heading>${escapeHtml(plan.name)}</h2><dl class="plan-detail-facts"><div><dt>Reading</dt><dd>${escapeHtml(plan.dailyLoad)}</dd></div><div><dt>Duration</dt><dd>${escapeHtml(plan.duration)}</dd></div><div><dt>Shape</dt><dd>${escapeHtml(plan.shape)}</dd></div></dl><div class="plan-method">${plan.method.map((line) => `<p>${escapeHtml(line)}</p>`).join("")}</div>${tracks}${source}<div class="plan-flow-actions"><button class="action" type="button" data-plan-choose ${plan.state === "active" || plan.state === "finished" ? "disabled" : ""}>${action}</button><button class="text-button" type="button" data-plan-back>Back</button></div>`;
  } else {
    const outgoing = profile.plan;
    const resume = plan.state === "paused";
    const first = plan.kind === "finite" ? "day 1" : "day 1 of every list";
    target.innerHTML = `<h2 tabindex="-1" data-plan-heading>${resume ? `Go back to ${escapeHtml(plan.shortName)}?` : `Read ${escapeHtml(plan.shortName)} instead?`}</h2><ul class="plan-outcomes"><li><span>Leaving</span><div><strong>${outgoing ? escapeHtml(outgoing.name) : "No current plan"}</strong><small>${outgoing ? `Frozen at day ${outgoing.day}. It waits there — a plan you are not reading does not keep moving.` : "Nothing is set aside."}</small></div></li><li><span>${resume ? "Resuming" : "Starting"}</span><div><strong>${escapeHtml(plan.name)}</strong><small>${resume ? `Picks up at day ${plan.day} — the day it froze on.` : `Today becomes ${first}.`}</small></div></li><li><span>The line</span><div><strong>${plan.kind === "finite" ? `Your Ledger becomes “Day 1 · ${plan.totalDays}”` : "Your Ledger stops counting down"}</strong><small>${plan.kind === "finite" ? "The rule fills a little each day until the last one." : "A cycling plan has no last day, so there is no finish line to fill."}</small></div></li></ul><div class="plan-flow-actions"><button class="action" type="button" data-plan-confirm>${resume ? "Resume it" : `Start ${escapeHtml(plan.shortName)}`}</button><button class="text-button" type="button" data-plan-back>Cancel</button></div>`;
  }
}

function activate(view: View, direction: "forward" | "back" | "initial"): void {
  const body = root()?.querySelector<HTMLElement>("[data-sheet-body]");
  show(view);
  if (body) {
    body.scrollTop = view.scroll ?? 0;
    // A cross-sheet return makes the previously hidden panel measurable in
    // this frame. Reapply once laid out so the browser cannot clamp the saved
    // offset while its scroll range is still zero.
    if (direction === "back") requestAnimationFrame(() => requestAnimationFrame(() => {
      body.scrollTop = view.scroll ?? 0;
    }));
  }
  const focusTarget = direction === "back" && view.restoreFocus
    ? root()?.querySelector<HTMLElement>(view.restoreFocus)
    : direction === "initial"
      ? root()?.querySelector<HTMLElement>("[data-plan-view=\"catalog\"] h2")
      : root()?.querySelector<HTMLElement>(`[data-plan-view="${view.name}"] [data-plan-heading]`);
  focusTarget?.focus({ preventScroll: true });
}

function navigate(view: View, push = true): void {
  const body = root()?.querySelector<HTMLElement>("[data-sheet-body]");
  const message = root()?.querySelector<HTMLElement>("[data-plan-message]"); if (message) message.textContent = "";
  const previous = stack.at(-1);
  if (previous) {
    previous.scroll = body?.scrollTop ?? 0;
    previous.restoreFocus = previous.name === "catalog" && "planId" in view
      ? `[data-plan-card="${CSS.escape(view.planId)}"]`
      : previous.name === "detail" ? "[data-plan-choose]" : undefined;
  }
  if (push) { stack.push(view); history.pushState({ planFlow: true }, ""); historyDepth++; }
  else stack[stack.length - 1] = view;
  activate(view, "forward");
}

async function switchTo(plan: CatalogPlan): Promise<void> {
  if (!profile || busy) return; busy = true;
  let committed = false;
  const disabledBefore = new Map<HTMLButtonElement, boolean>();
  root()?.querySelectorAll<HTMLButtonElement>("button").forEach((button) => {
    disabledBefore.set(button, button.disabled);
    button.disabled = true;
  });
  try {
    const response = await fetch("/api/profile/plan", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ planId: plan.id, expectedPlanId: profile.plan?.id ?? null, revision: profile.planRevision }) });
    const data = await jsonBody<{ error?: string }>(response);
    if (!response.ok) {
      if (response.status === 409) {
        await refresh();
        if (stack.at(-1)?.name === "confirm") stack.pop();
        if (historyDepth > 1) {
          historyDepth -= 1;
          reconcilingStaleHistory = true;
          history.back();
        }
        activate(stack.at(-1)!, "back");
        root()!.querySelector<HTMLElement>("[data-plan-message]")!.textContent = "Your plan changed elsewhere. The catalog has been refreshed.";
      }
      else root()!.querySelector<HTMLElement>("[data-plan-message]")!.textContent = data.error ?? "The plan could not be changed.";
      return;
    }
    committed = true;
    await invalidateReadingSnapshots(true).catch(() => undefined);
    if (onboarding) {
      const bootstrapResponse = await fetch("/api/bootstrap", { cache: "no-store" }).catch(() => null);
      if (!bootstrapResponse?.ok) {
        controller?.close();
        location.reload();
        return;
      }
      const bootstrap = await bootstrapResponse.json() as Bootstrap;
      dispatchEvent(new CustomEvent(PLAN_CHANGED_EVENT, { detail: bootstrap }));
      // Catalog pages normally reload after a commit. Onboarding reuses this
      // same DOM after Scripture Back, so return its controls to their prior
      // enabled state before the sheet is handed off.
      for (const [button, disabled] of disabledBefore) {
        if (button.isConnected) button.disabled = disabled;
      }
      finishOnboarding("continue", plan.id);
    } else {
      controller?.close();
      location.reload();
    }
    return;
  } catch { root()!.querySelector<HTMLElement>("[data-plan-message]")!.textContent = "The plan could not be changed. Check your connection and try again."; }
  finally {
    busy = false;
    if (!committed) {
      for (const [button, disabled] of disabledBefore) {
        if (button.isConnected) button.disabled = disabled;
      }
    }
  }
}

export async function openPlanCatalog(nextSource: Source = "plan", resumeOnboarding = false): Promise<void> {
  if (nextSource !== "onboarding") onboardingReturn = null;
  root()?.setAttribute("data-plan-source", nextSource); await refresh();
  stack = [{ name: "catalog", ...(resumeOnboarding && onboardingReturn ? onboardingReturn : {}) }];
  const host = root();
  const isOnboarding = nextSource === "onboarding";
  const heading = host?.querySelector<HTMLElement>("[data-plan-catalog-heading]");
  if (heading) heading.textContent = isOnboarding ? "Choose how you’ll read" : "Reading plans";
  host?.querySelector<HTMLElement>("[data-plan-onboarding-copy]")?.toggleAttribute("hidden", !isOnboarding);
  host?.querySelector<HTMLElement>("[data-plan-onboarding-actions]")?.toggleAttribute("hidden", !isOnboarding);
  host?.querySelector<HTMLElement>("[data-plan-close]")?.toggleAttribute("hidden", isOnboarding);
  if (!isOnboarding) root()?.querySelector<HTMLElement>("[data-sheet-progress]")?.setAttribute("hidden", "");
  else root()?.querySelector<HTMLElement>("[data-sheet-progress]")?.removeAttribute("hidden");
  const message = root()?.querySelector<HTMLElement>("[data-plan-message]"); if (message) message.textContent = "";
  show(stack[0]);
  controller ??= createSheet("plan-flow", { onClose: () => {
    stack = [{ name: "catalog" }];
    if (historyDepth > 0) { unwinding = true; history.go(-historyDepth); historyDepth = 0; }
    if (onboarding && !onboardingClosing) {
      const callbacks = onboarding;
      onboarding = null;
      onboardingReturn = null;
      callbacks.abandon();
    }
    onboardingClosing = false;
  } });
  if (!controller?.isOpen()) {
    history.pushState({ planFlow: true }, ""); historyDepth = 1; controller?.open();
    activate(stack[0], resumeOnboarding && onboardingReturn ? "back" : "initial");
  }
}
export async function openOnboardingPlanFlow(callbacks: OnboardingCallbacks, options: OnboardingOptions): Promise<void> {
  onboarding = callbacks;
  await openPlanCatalog("onboarding", Boolean(onboardingReturn));
  controller?.setProgress(options.progress);
}
export async function openPlanDetail(planId: string, nextSource: Source = "plan"): Promise<void> { await openPlanCatalog(nextSource); navigate({ name: "detail", planId }); }

root()?.addEventListener("click", (event) => {
  const button = (event.target as Element).closest<HTMLButtonElement>("button"); if (!button) return;
  if (button.matches("[data-plan-close]")) controller?.close();
  else if (button.dataset.planCard) navigate({ name: "detail", planId: button.dataset.planCard });
  else if (button.matches("[data-plan-back]")) history.back();
  else if (button.matches("[data-plan-choose]")) { const view = stack.at(-1); if (view && "planId" in view) navigate({ name: "confirm", planId: view.planId }); }
  else if (button.matches("[data-plan-confirm]")) { const view = stack.at(-1); if (view && "planId" in view) { const plan = selected(view.planId); if (plan) void switchTo(plan); } }
  else if (button.matches("[data-plan-default]")) {
    const plan = selected("horner");
    if (!plan) return;
    if (plan.state === "active") finishOnboarding("continue");
    else void switchTo(plan);
  }
  else if (button.matches("[data-plan-skip]")) finishOnboarding("skip");
});
addEventListener("popstate", () => {
  if (unwinding) { unwinding = false; return; }
  if (reconcilingStaleHistory) { reconcilingStaleHistory = false; return; }
  if (!controller?.isOpen()) return;
  historyDepth = Math.max(0, historyDepth - 1);
  if (stack.length > 1) { stack.pop(); activate(stack.at(-1)!, "back"); } else controller.close();
});
addEventListener(eventName, (event) => { const detail = (event as CustomEvent<{ planId?: string; source?: Source }>).detail; void (detail?.planId ? openPlanDetail(detail.planId, detail.source) : openPlanCatalog(detail?.source)); });
