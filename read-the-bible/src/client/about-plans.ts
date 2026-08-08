import { byId, type CatalogPlan, type Profile } from "./shared";
import { openPlanDetail } from "./plan-flow";
import { readPlanProfile, requestPlanRestart, requestPlanSwitch } from "./plan-mutations";

const stateCopy = (plan: CatalogPlan): string => {
  if (plan.state === "active") return `Current · day ${plan.day}`;
  if (plan.state === "paused") return `Paused · day ${plan.day}`;
  if (plan.state === "finished") return "Finished · starts again at day 1";
  return "Not started";
};

export function setupAboutPlans(): void {
  const form = byId<HTMLFormElement>("about-plan-form");
  const fieldset = byId<HTMLFieldSetElement>("about-plan-fields");
  const save = byId<HTMLButtonElement>("about-plan-save");
  const message = byId<HTMLElement>("about-plan-message");
  let profile: Profile | null = null;
  let busy = false;
  let restartPlanId: string | null = null;
  let restartRequestId: string | null = null;

  const restartIdFor = (planId: string): string => {
    if (restartPlanId !== planId || !restartRequestId) {
      restartPlanId = planId;
      restartRequestId = crypto.randomUUID();
    }
    return restartRequestId;
  };

  const checkedPlanId = (): string | null =>
    form.querySelector<HTMLInputElement>('input[name="active-plan"]:checked')?.value ?? null;

  const selectedPlan = (): CatalogPlan | undefined => {
    const id = checkedPlanId();
    return id ? profile?.planStates.find((plan) => plan.id === id) : undefined;
  };

  const renderSave = (): void => {
    const plan = selectedPlan();
    const changed = Boolean(plan && plan.id !== profile?.plan?.id);
    save.disabled = busy || !changed;
    save.textContent = busy ? "Saving…" : "Save active plan";
  };

  const applyProfile = (next: Profile): void => {
    profile = next;
    form.querySelectorAll<HTMLElement>("[data-about-plan]").forEach((row) => {
      const plan = next.planStates.find((candidate) => candidate.id === row.dataset.aboutPlan);
      row.hidden = !plan;
      if (!plan) return;
      const input = row.querySelector<HTMLInputElement>('input[name="active-plan"]')!;
      input.checked = plan.state === "active";
      row.toggleAttribute("data-current", plan.state === "active");
      const state = row.querySelector<HTMLElement>("[data-about-plan-state]");
      if (state) state.textContent = stateCopy(plan);
    });
    fieldset.disabled = false;
    renderSave();
  };

  const refresh = async (): Promise<void> => applyProfile(await readPlanProfile());

  form.addEventListener("change", (event) => {
    if (!(event.target instanceof HTMLInputElement) || event.target.name !== "active-plan") return;
    message.textContent = "";
    if (event.target.value !== restartPlanId) {
      restartPlanId = null;
      restartRequestId = null;
    }
    renderSave();
  });

  form.addEventListener("click", (event) => {
    const info = (event.target as Element).closest<HTMLButtonElement>("[data-about-plan-info]");
    if (!info?.dataset.aboutPlanInfo) return;
    message.textContent = "";
    void openPlanDetail(info.dataset.aboutPlanInfo, "about").catch(() => {
      message.textContent = "Plan details could not be loaded. Check your connection and try again.";
    });
  });

  form.addEventListener("submit", (event) => {
    event.preventDefault();
    const plan = selectedPlan();
    if (!profile || !plan || plan.id === profile.plan?.id || busy) return;
    busy = true;
    fieldset.disabled = true;
    message.textContent = "";
    renderSave();
    void (async () => {
      try {
        const result = plan.state === "finished"
          ? await requestPlanRestart(profile!, plan.id, restartIdFor(plan.id))
          : await requestPlanSwitch(profile!, plan.id);
        if (result.ok) {
          location.reload();
          return;
        }
        if (result.status === 409) {
          restartPlanId = null;
          restartRequestId = null;
          await refresh();
          message.textContent = "Your plan changed elsewhere. The current plan has been refreshed.";
          return;
        }
        message.textContent = result.error;
      } catch {
        message.textContent = plan.state === "finished"
          ? "The plan could not be restarted. Check your connection and try again."
          : "The plan could not be changed. Check your connection and try again.";
      } finally {
        busy = false;
        fieldset.disabled = false;
        renderSave();
      }
    })();
  });

  void refresh().catch(() => {
    message.textContent = "Your plans could not be loaded. Check your connection and refresh.";
  });
}
