// The one-time invitation to turn on the daily reminder.
//
// It is offered the first time the app is opened from the Home Screen, because
// that is the only place iOS will grant it, and because someone who has just
// installed a reading app is being asked about the thing they came for. Asked
// once: declining is remembered and never raised again here. The switch on
// /profile is the way back in either direction.
//
// It borrows the walkthrough's sheet, with one step and no progress bar —
// there is only one question — and it stands down entirely when the
// walkthrough may still appear, so the two are never stacked.
import { createSheet } from "./sheet";
import { onboardingPending } from "./shared";
import {
  currentSubscription, enablePush, markOffered, offered, pushSupported,
  registerSubscription, standalone,
} from "./push";

const OFFLINE_OFFERED_KEY = "read-the-bible-offline-offered";
const OFFLINE_OFFER_RESOLVED_EVENT = "read-the-bible:offline-offer-resolved";
const offlineAnswered = (): boolean => {
  try { return localStorage.getItem(OFFLINE_OFFERED_KEY) !== null; } catch { return false; }
};
let offlineResolved = offlineAnswered();

const copy = document.getElementById("notify-copy");
const action = document.getElementById("notify-action") as HTMLButtonElement | null;
const dismiss = document.getElementById("notify-dismiss") as HTMLButtonElement | null;

const RESULTS: Record<string, string> = {
  enabled: "Set. Your reading will find you each morning.",
  denied: "Notifications are turned off for this app. You can allow them in your device settings.",
  failed: "That did not work. You can try again from your profile.",
  unsupported: "This browser cannot send notifications.",
};

if (copy && action && dismiss) {
  // Pushing the sheet back down, tapping away, or pressing Escape are all the
  // same answer as "Not now", and all of them are remembered.
  const sheet = createSheet("notify-sheet", { onClose: markOffered });

  dismiss.addEventListener("click", () => sheet?.close());

  action.addEventListener("click", () => {
    // The permission prompt has to see the click that opened it, so this call
    // is made before anything is awaited and the promise is handled after.
    const outcome = enablePush();
    markOffered();
    action.hidden = true;
    dismiss.textContent = "Close";
    void outcome.then((result) => {
      if (result === "dismissed") {
        // They closed the browser's own prompt; nothing more to say.
        sheet?.close();
        return;
      }
      copy.textContent = RESULTS[result] ?? RESULTS.failed;
      if (result === "enabled") setTimeout(() => sheet?.close(), 2600);
    });
  });

  // Standalone only, once, and only while the question is still open — a
  // reader who has already answered the browser is not asked again.
  const wanted = (): boolean =>
    standalone() && pushSupported() && !offered() && Notification.permission === "default"
    // The first installed conversation is making the Bible available offline.
    // The reminder waits for a later launch rather than stacking two sheets.
    && offlineResolved;

  if (sheet) {
    let openTimer: number | null = null;
    const openWhenWanted = (): void => {
      if (!wanted() || sheet.isOpen() || openTimer !== null) return;
      openTimer = window.setTimeout(() => {
        openTimer = null;
        if (wanted() && !sheet.isOpen()) sheet.open();
      }, 600);
    };
    addEventListener(OFFLINE_OFFER_RESOLVED_EVENT, () => {
      offlineResolved = true;
      openWhenWanted();
    });
    if (wanted()) {
      if (!onboardingPending()) {
        openWhenWanted();
      } else {
        // The walkthrough may still claim this page load. If it stands down
        // because a profile already exists — the first standalone open of an app
        // installed from Safari — the reading page announces install-invite, and
        // that is this sheet's moment: the first open from the Home Screen is
        // exactly when the reminder question makes sense. If the walkthrough
        // actually runs, no invite fires, and this waits for the next morning
        // rather than stacking a second sheet on the first.
        addEventListener("read-the-bible:install-invite", openWhenWanted, { once: true });
      }
    }
  }
}

// Reinstalling the app, or clearing the site's data, can leave a browser
// holding a live subscription the server has no row for. Handing it back once
// a session is enough to repair that quietly.
const HEALED = "read-the-bible-push-synced";
if (pushSupported() && Notification.permission === "granted" && !sessionStorage.getItem(HEALED)) {
  try { sessionStorage.setItem(HEALED, "1"); } catch { /* private mode */ }
  void currentSubscription().then((subscription) => {
    if (subscription) void registerSubscription(subscription);
  });
}
