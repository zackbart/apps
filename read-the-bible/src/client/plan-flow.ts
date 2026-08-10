import { createSheet } from "./sheet";
import { escapeHtml, type CatalogPlan, type Profile } from "./shared";
import { readPlanProfile, requestPlanSwitch } from "./plan-mutations";

type Source = "plan" | "about";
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
let aboutDetailOpener: HTMLElement | null = null;
let aboutDetailGeneration = 0;

const root = (): HTMLElement | null => document.getElementById("plan-flow");
const controllerForFlow = (): ReturnType<typeof createSheet> => {
  controller ??= createSheet("plan-flow", { onClose: () => {
    aboutDetailGeneration++;
    const restore = aboutDetailOpener;
    aboutDetailOpener = null;
    stack = [{ name: "catalog" }];
    if (historyDepth > 0) { unwinding = true; history.go(-historyDepth); historyDepth = 0; }
    // Browser Back may apply its own focus restoration after popstate. The
    // second frame keeps About's explicit More info opener authoritative.
    if (restore?.isConnected) requestAnimationFrame(() => requestAnimationFrame(() => {
      restore.focus({ preventScroll: true });
    }));
  } });
  return controller;
};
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
  profile = await readPlanProfile();
}

// The foot is the sheet's, so it is relabelled rather than rewritten. The
// job each button is doing this time is carried on the same data attributes
// the click handler already dispatches on — the button is the constant and
// the errand is what changes.
type FootPlan = { primary: string; primaryRole: string; primaryDisabled?: boolean; secondary?: string; secondaryRole?: string };

function setFoot(host: HTMLElement, plan: FootPlan): void {
  const primary = host.querySelector<HTMLButtonElement>("[data-plan-primary]");
  const secondary = host.querySelector<HTMLButtonElement>("[data-plan-secondary]");
  const roles = ["data-plan-close", "data-plan-choose", "data-plan-confirm", "data-plan-back"];
  for (const button of [primary, secondary]) {
    if (button) for (const role of roles) button.removeAttribute(role);
  }
  if (primary) {
    primary.textContent = plan.primary;
    primary.disabled = plan.primaryDisabled ?? false;
    primary.setAttribute(plan.primaryRole, "");
  }
  if (secondary) {
    secondary.hidden = !plan.secondary;
    if (plan.secondary && plan.secondaryRole) {
      secondary.textContent = plan.secondary;
      secondary.setAttribute(plan.secondaryRole, "");
    }
  }
}

function show(view: View): void {
  const host = root(); if (!host || !profile) return;
  host.querySelectorAll<HTMLElement>("[data-plan-view]").forEach((node) => { node.hidden = node.dataset.planView !== view.name; });
  const sheet = controllerForFlow();
  if (view.name === "catalog") {
    decoratePlanCards(host, profile);
    sheet?.setTitle("Reading plans");
    setFoot(host, { primary: "Done", primaryRole: "data-plan-close" });
    return;
  }
  const plan = selected(view.planId); if (!plan) return;
  const target = host.querySelector<HTMLElement>(`[data-plan-view="${view.name}"]`)!;
  if (view.name === "detail") {
    const informational = host.dataset.planSource === "about";
    const tracks = plan.kind === "repeat" ? `<div class="plan-detail-block"><span class="sheet-block-label">The lists</span>${plan.tracks.map((track) => `<details class="plan-track"><summary><span><strong>${escapeHtml(track.name)}</strong><small>${escapeHtml(track.summary)}</small></span><span>${track.length} days</span></summary><p>${track.length} chapters, then this list begins again.</p></details>`).join("")}</div>` : `<div class="plan-detail-block"><span class="sheet-block-label">When it ends</span><p>Day ${plan.totalDays} is the last reading. After the completion note, daily delivery pauses until you choose another plan.</p></div>`;
    const action = plan.state === "active" ? "You’re reading this" : plan.state === "paused" ? `Resume at day ${plan.day}` : plan.state === "finished" ? "Finished" : `Read ${plan.shortName}`;
    const source = plan.attribution ? `<p class="plan-source">${plan.source ? `<a href="${escapeHtml(plan.source)}" target="_blank" rel="noopener noreferrer">${escapeHtml(plan.attribution)}’s original guide ↗</a>` : escapeHtml(plan.attribution)}</p>` : "";
    sheet?.setTitle(plan.name);
    setFoot(host, informational
      ? { primary: "Done", primaryRole: "data-plan-close" }
      : {
          primary: action,
          primaryRole: "data-plan-choose",
          primaryDisabled: plan.state === "active" || plan.state === "finished",
          secondary: "Back",
          secondaryRole: "data-plan-back",
        });
    target.innerHTML = `<dl class="plan-detail-facts"><div><dt>Reading</dt><dd>${escapeHtml(plan.dailyLoad)}</dd></div><div><dt>Duration</dt><dd>${escapeHtml(plan.duration)}</dd></div><div><dt>Shape</dt><dd>${escapeHtml(plan.shape)}</dd></div></dl><div class="plan-method">${plan.method.map((line) => `<p>${escapeHtml(line)}</p>`).join("")}</div>${tracks}${source}`;
  } else {
    const outgoing = profile.plan;
    const resume = plan.state === "paused";
    const first = plan.kind === "finite" ? "day 1" : "day 1 of every list";
    sheet?.setTitle(resume ? `Go back to ${plan.shortName}?` : `Read ${plan.shortName} instead?`);
    setFoot(host, {
      primary: resume ? "Resume it" : `Start ${plan.shortName}`,
      primaryRole: "data-plan-confirm",
      secondary: "Cancel",
      secondaryRole: "data-plan-back",
    });
    target.innerHTML = `<ul class="plan-outcomes"><li><span>Leaving</span><div><strong>${outgoing ? escapeHtml(outgoing.name) : "No current plan"}</strong><small>${outgoing ? `Frozen at day ${outgoing.day}. It waits there — a plan you are not reading does not keep moving.` : "Nothing is set aside."}</small></div></li><li><span>${resume ? "Resuming" : "Starting"}</span><div><strong>${escapeHtml(plan.name)}</strong><small>${resume ? `Picks up at day ${plan.day} — the day it froze on.` : `Today becomes ${first}.`}</small></div></li><li><span>The line</span><div><strong>${plan.kind === "finite" ? `Your Ledger becomes “Day 1 · ${plan.totalDays}”` : "Your Ledger stops counting down"}</strong><small>${plan.kind === "finite" ? "The rule fills a little each day until the last one." : "A cycling plan has no last day, so there is no finish line to fill."}</small></div></li></ul>`;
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
  // Every view now lands on the sheet's own heading, which is the one thing
  // that has already been rewritten to say where the reader is. Coming back
  // is the exception: they are returning to something they left, so they are
  // put back on the control they left from.
  const focusTarget = direction === "back" && view.restoreFocus
    ? root()?.querySelector<HTMLElement>(view.restoreFocus)
    : controllerForFlow()?.heading;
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
    const result = await requestPlanSwitch(profile, plan.id);
    if (!result.ok) {
      if (result.status === 409) {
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
      else root()!.querySelector<HTMLElement>("[data-plan-message]")!.textContent = result.error;
      return;
    }
    committed = true;
    controller?.close();
    location.reload();
    return;
  } catch { root()!.querySelector<HTMLElement>("[data-plan-message]")!.textContent = "The plan could not be changed. Check your connection and try again."; }
  finally {
    busy = false;
    if (!committed) {
      for (const [button, disabled] of disabledBefore) {
        if (button.isConnected) button.disabled = disabled;
      }
      // The foot outlives the view it was labelled for now — it used to be
      // rewritten wholesale, and a detached button was skipped by the guard
      // above. So the snapshot taken before the request can put back a state
      // that stopped being true while the request was in flight: a 409 sends
      // the reader back to a plan that is now the one they are reading, and
      // restoring "enabled" offers to switch them to it again. Whatever view
      // they are actually on gets the last word.
      const view = stack.at(-1);
      const host = root();
      if (view && host && profile) show(view);
    }
  }
}

export async function openPlanCatalog(nextSource: Source = "plan"): Promise<void> {
  root()?.setAttribute("data-plan-source", nextSource); await refresh();
  stack = [{ name: "catalog" }];
  const message = root()?.querySelector<HTMLElement>("[data-plan-message]"); if (message) message.textContent = "";
  show(stack[0]);
  controllerForFlow();
  if (!controller?.isOpen()) {
    history.pushState({ planFlow: true }, ""); historyDepth = 1; controller?.open();
    activate(stack[0], "initial");
  }
}
export async function openPlanDetail(planId: string, nextSource: Source = "plan"): Promise<void> {
  if (nextSource !== "about") { await openPlanCatalog(nextSource); navigate({ name: "detail", planId }); return; }
  const generation = ++aboutDetailGeneration;
  const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  root()?.setAttribute("data-plan-source", nextSource);
  let nextProfile: Profile;
  try { nextProfile = await readPlanProfile(); } catch (error) {
    if (generation !== aboutDetailGeneration) return;
    aboutDetailOpener = null;
    throw error;
  }
  if (generation !== aboutDetailGeneration) return;
  profile = nextProfile;
  if (!selected(planId)) { aboutDetailOpener = null; throw new Error("plan"); }
  aboutDetailOpener = opener;
  stack = [{ name: "detail", planId }];
  const message = root()?.querySelector<HTMLElement>("[data-plan-message]"); if (message) message.textContent = "";
  controllerForFlow();
  if (!controller?.isOpen()) {
    history.pushState({ planFlow: true }, "");
    historyDepth = 1;
    controller?.open();
  }
  activate(stack[0], "initial");
}

root()?.addEventListener("click", (event) => {
  const button = (event.target as Element).closest<HTMLButtonElement>("button"); if (!button) return;
  if (button.matches("[data-plan-close]")) controller?.close();
  else if (button.dataset.planCard) navigate({ name: "detail", planId: button.dataset.planCard });
  else if (button.matches("[data-plan-back]")) history.back();
  else if (button.matches("[data-plan-choose]")) { const view = stack.at(-1); if (view && "planId" in view) navigate({ name: "confirm", planId: view.planId }); }
  else if (button.matches("[data-plan-confirm]")) { const view = stack.at(-1); if (view && "planId" in view) { const plan = selected(view.planId); if (plan) void switchTo(plan); } }
});
addEventListener("popstate", () => {
  if (unwinding) { unwinding = false; return; }
  if (reconcilingStaleHistory) { reconcilingStaleHistory = false; return; }
  if (!controller?.isOpen()) return;
  historyDepth = Math.max(0, historyDepth - 1);
  if (stack.length > 1) { stack.pop(); activate(stack.at(-1)!, "back"); } else controller.close();
});
addEventListener(eventName, (event) => { const detail = (event as CustomEvent<{ planId?: string; source?: Source }>).detail; void (detail?.planId ? openPlanDetail(detail.planId, detail.source) : openPlanCatalog(detail?.source)); });
