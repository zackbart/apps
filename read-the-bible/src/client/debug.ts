// The debug menu: a small button pinned to the bottom-right corner that
// expands into staging-only tools — wipe every reader, rehearse deliveries,
// jump the rotation forward a day. BaseLayout only imports this module off
// the production domain, and it renders nothing unless /api/debug/info
// answers, so the DEBUG_TOOLS flag on the Worker stays the single authority.

type DebugInfo = {
  readers: number;
  subscriptions: number;
  emails: number;
  kindles: number;
  date: string;
  hour: number;
  audioCorpus: { bsb: "canonical" | "invalid" } | { bsb: "staged"; id: string };
};

const info = async (): Promise<DebugInfo | null> => {
  try {
    const response = await fetch("/api/debug/info");
    if (!response.ok) return null;
    return await response.json() as DebugInfo;
  } catch {
    return null;
  }
};

const post = async (path: string): Promise<{ ok: boolean; error?: string }> => {
  try {
    const response = await fetch(`/api/debug/${path}`, { method: "POST" });
    const body = await response.json().catch(() => ({})) as { error?: string };
    return { ok: response.ok, error: body.error };
  } catch {
    return { ok: false, error: "Request failed." };
  }
};

const render = (initial: DebugInfo): void => {
  const root = document.createElement("div");
  root.className = "debug-fab";
  root.innerHTML = `
    <div class="debug-panel" id="debug-panel" hidden>
      <p class="debug-stats" id="debug-stats"></p>
      <p class="debug-stats" id="debug-audio-prefetch"></p>
      <div class="debug-actions">
        <button class="text-button" type="button" data-debug="advance-day">Advance my day</button>
        <button class="text-button" type="button" data-debug="reset-deliveries">Reset delivery markers</button>
        <button class="text-button" type="button" data-debug="run-delivery">Run hourly delivery</button>
        <button class="text-button" type="button" data-debug="reset-device">Wipe this device</button>
        <button class="text-button debug-danger" type="button" data-debug="wipe-readers">Wipe all readers</button>
      </div>
      <p class="debug-status" id="debug-status" aria-live="polite"></p>
    </div>
    <button class="action debug-fab-toggle" type="button" aria-expanded="false" aria-controls="debug-panel">Debug</button>
  `;
  document.body.appendChild(root);

  const panel = root.querySelector<HTMLElement>("#debug-panel")!;
  const stats = root.querySelector<HTMLElement>("#debug-stats")!;
  const audioPrefetch = root.querySelector<HTMLElement>("#debug-audio-prefetch")!;
  const status = root.querySelector<HTMLElement>("#debug-status")!;
  const toggle = root.querySelector<HTMLButtonElement>(".debug-fab-toggle")!;

  let known = initial;
  const showStats = (): void => {
    const bsbCorpus = known.audioCorpus.bsb === "staged"
      ? `BSB stage ${known.audioCorpus.id}`
      : known.audioCorpus.bsb === "canonical" ? "BSB canonical" : "BSB config invalid";
    stats.textContent = `${known.readers} readers · ${known.subscriptions} push subs · `
      + `${known.emails} email · ${known.kindles} kindle · ${bsbCorpus} — server day ${known.date}, hour ${known.hour}`;
  };
  const refresh = async (): Promise<void> => {
    const next = await info();
    if (next) known = next;
    showStats();
  };
  showStats();

  const showAudioPrefetch = (reason = document.documentElement.dataset.audioPrefetch ?? "not-playing"): void => {
    audioPrefetch.textContent = `Audio preload · ${reason}`;
  };
  showAudioPrefetch();
  addEventListener("read-the-bible:audio-prefetch", (event) => {
    const reason = (event as CustomEvent<{ reason?: string }>).detail?.reason;
    if (reason) showAudioPrefetch(reason);
  });

  toggle.addEventListener("click", () => {
    const open = panel.hidden;
    panel.hidden = !open;
    toggle.setAttribute("aria-expanded", String(open));
    if (open) void refresh();
  });

  const say = (text: string): void => {
    status.textContent = text;
  };

  const run = async (action: string, button: HTMLButtonElement): Promise<void> => {
    if (action === "reset-device") {
      location.href = "/reset";
      return;
    }
    if (action === "wipe-readers"
      && !confirm(`Delete all ${known.readers} readers, their progress, and their push subscriptions?`)) return;
    button.disabled = true;
    say("Working…");
    const result = await post(action);
    button.disabled = false;
    if (!result.ok) {
      say(result.error ?? "Failed.");
      return;
    }
    // This device's cookie now names a reader that no longer exists, so the
    // wipe finishes by starting this browser over too.
    if (action === "wipe-readers") {
      location.href = "/reset";
      return;
    }
    // A day jump changes what every page shows; reload rather than reconcile.
    if (action === "advance-day") {
      location.reload();
      return;
    }
    say("Done.");
    void refresh();
  };

  root.addEventListener("click", (event) => {
    const button = (event.target as HTMLElement).closest<HTMLButtonElement>("[data-debug]");
    if (button) void run(button.dataset.debug!, button);
  });
};

void (async () => {
  const initial = await info();
  if (initial) render(initial);
})();

// Imported for its side effect alone; the marker keeps it a module.
export {};
