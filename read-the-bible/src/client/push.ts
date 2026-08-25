import { track } from "./analytics";
// Daily notifications, on the browser's side.
//
// The constraint that shapes all of this is iOS: since 16.4 Safari will only
// grant Web Push to a site that has been added to the Home Screen, and only
// from a real click. So the invitation is offered once, in standalone mode,
// from a button — and everywhere else this module reports honestly that it
// cannot help rather than pretending a switch works.

export type PushState = "unsupported" | "needs-install" | "default" | "granted" | "denied";
export type PushOutcome = "enabled" | "denied" | "dismissed" | "unsupported" | "failed";

// Asked once, remembered forever: declining is an answer, not a reason to ask
// again tomorrow.
export const PUSH_OFFERED_KEY = "read-the-bible-push-offered";

export const standalone = (): boolean =>
  matchMedia("(display-mode: standalone)").matches
  || (navigator as Navigator & { standalone?: boolean }).standalone === true;

export const pushSupported = (): boolean =>
  "serviceWorker" in navigator && "PushManager" in self && "Notification" in self;

// iOS Safari in a tab exposes no PushManager at all; the missing step is the
// Home Screen, which is worth saying rather than calling the browser unable.
export const isIos = (): boolean =>
  /iPhone|iPad|iPod/.test(navigator.userAgent)
  || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);

export const pushState = (): PushState => {
  if (!pushSupported()) return isIos() && !standalone() ? "needs-install" : "unsupported";
  const permission = Notification.permission;
  return permission === "granted" || permission === "denied" ? permission : "default";
};

export const offered = (): boolean => {
  try {
    return localStorage.getItem(PUSH_OFFERED_KEY) !== null;
  } catch {
    return true;
  }
};

export const markOffered = (): void => {
  try {
    localStorage.setItem(PUSH_OFFERED_KEY, "1");
  } catch {
    /* private mode */
  }
};

// applicationServerKey predates the platform accepting a base64url string, so
// the 65-byte point is handed over as bytes.
const applicationServerKey = (key: string): Uint8Array<ArrayBuffer> => {
  const base64 = key.replaceAll("-", "+").replaceAll("_", "/");
  const binary = atob(base64.padEnd(base64.length + ((4 - (base64.length % 4)) % 4), "="));
  return Uint8Array.from(binary, (character) => character.charCodeAt(0));
};

const publicKey = async (): Promise<string | null> => {
  try {
    const response = await fetch("/api/push/key");
    if (!response.ok) return null;
    const data = await response.json() as { key?: string | null };
    return data.key || null;
  } catch {
    return null;
  }
};

export const currentSubscription = async (): Promise<PushSubscription | null> => {
  if (!pushSupported()) return null;
  try {
    const registration = await navigator.serviceWorker.ready;
    return await registration.pushManager.getSubscription();
  } catch {
    return null;
  }
};

// Registering an existing subscription again is how the server heals: the
// insert is an upsert on the endpoint, so a reader whose row was lost gets it
// back the next time they open the profile.
export const registerSubscription = async (subscription: PushSubscription): Promise<boolean> => {
  try {
    const response = await fetch("/api/push/subscribe", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(subscription.toJSON()),
    });
    return response.ok;
  } catch {
    return false;
  }
};

/**
 * Turn notifications on. Must be called straight out of a click handler with
 * nothing awaited first, or the permission prompt is refused as un-gestured.
 */
const requestPush = async (): Promise<PushOutcome> => {
  if (!pushSupported()) return "unsupported";
  const permission = await Notification.requestPermission();
  if (permission !== "granted") return permission === "denied" ? "denied" : "dismissed";

  const key = await publicKey();
  if (!key) return "failed";
  try {
    const registration = await navigator.serviceWorker.ready;
    const subscription = await registration.pushManager.getSubscription()
      ?? await registration.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: applicationServerKey(key),
      });
    return await registerSubscription(subscription) ? "enabled" : "failed";
  } catch {
    return "failed";
  }
};

export const enablePush = async (): Promise<PushOutcome> => {
  // requestPush reaches the permission prompt before its first await, so the
  // click that called this is still the gesture the browser sees.
  const outcome = await requestPush();
  track("notifications_changed", { outcome });
  return outcome;
};

// The browser is told first and the server second: a subscription the browser
// has dropped can never be delivered to anyway, and the server row would only
// be found dead on the next send.
export const disablePush = async (): Promise<boolean> => {
  const subscription = await currentSubscription();
  if (!subscription) return true;
  const { endpoint } = subscription;
  try {
    await subscription.unsubscribe();
  } catch {
    /* the row still goes, below */
  }
  try {
    track("notifications_changed", { outcome: "disabled" });
    const response = await fetch("/api/push/unsubscribe", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ endpoint }),
    });
    return response.ok;
  } catch {
    return false;
  }
};
