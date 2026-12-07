import { AUDIO_ASSET_VERSION } from "../audio";
import type { Reading, Translation } from "./shared";

export const OFFLINE_AUDIO_CACHE = "audio-offline-v1";
export const OFFLINE_AUDIO_MANIFEST_URL = "/__offline-audio/manifest.json";
const MANIFEST_SCHEMA = 1;
const QUOTA_RESERVE_BYTES = 2 * 1024 * 1024;

type OfflineItem = {
  url: string;
  reference: string;
  expectedBytes: number;
  storedBytes: number;
  complete: boolean;
};

export type OfflineAudioManifest = {
  schema: 1;
  date: string;
  dateLabel: string;
  translation: string;
  translationName: string;
  assetVersion: string;
  expectedBytes: number;
  storedBytes: number;
  complete: boolean;
  items: OfflineItem[];
};

type DownloadDescriptor = Pick<OfflineAudioManifest,
  "date" | "dateLabel" | "translation" | "translationName" | "assetVersion"
> & { items: Array<Pick<OfflineItem, "url" | "reference">> };

type OfflineAudioElements = {
  root: HTMLElement;
  summary: HTMLElement;
  detail: HTMLElement;
  progress: HTMLProgressElement;
  primary: HTMLButtonElement;
  secondary: HTMLButtonElement;
};

export type OfflineAudioState =
  | "unavailable"
  | "idle"
  | "estimating"
  | "confirm"
  | "downloading"
  | "partial"
  | "complete"
  | "stale"
  | "error";

const formatBytes = (bytes: number): string => {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 MB";
  const mib = bytes / (1024 * 1024);
  return `${mib < 10 ? mib.toFixed(1) : Math.round(mib)} MB`;
};

export const chapterCountLabel = (count: number): string =>
  `${count} ${count === 1 ? "chapter" : "chapters"}`;

const manifestRequest = (): Request => new Request(new URL(OFFLINE_AUDIO_MANIFEST_URL, location.origin));
const canonicalRequest = (url: string): Request => new Request(new URL(url, location.origin), { method: "GET" });

const validManifest = (value: unknown): value is OfflineAudioManifest => {
  if (!value || typeof value !== "object") return false;
  const manifest = value as Partial<OfflineAudioManifest>;
  return manifest.schema === MANIFEST_SCHEMA
    && typeof manifest.date === "string"
    && typeof manifest.dateLabel === "string"
    && typeof manifest.translation === "string"
    && typeof manifest.translationName === "string"
    && typeof manifest.assetVersion === "string"
    && typeof manifest.expectedBytes === "number"
    && typeof manifest.storedBytes === "number"
    && typeof manifest.complete === "boolean"
    && Array.isArray(manifest.items)
    && manifest.items.every((item) => item
      && typeof item.url === "string"
      && typeof item.reference === "string"
      && Number.isSafeInteger(item.expectedBytes)
      && item.expectedBytes > 0
      && Number.isSafeInteger(item.storedBytes)
      && item.storedBytes >= 0
      && typeof item.complete === "boolean");
};

const readManifest = async (): Promise<OfflineAudioManifest | null> => {
  try {
    const cached = await caches.match(manifestRequest(), { cacheName: OFFLINE_AUDIO_CACHE });
    if (!cached) return null;
    const value: unknown = await cached.json();
    return validManifest(value) ? value : null;
  } catch {
    return null;
  }
};

const writeManifest = async (manifest: OfflineAudioManifest): Promise<void> => {
  const cache = await caches.open(OFFLINE_AUDIO_CACHE);
  await cache.put(manifestRequest(), new Response(JSON.stringify(manifest), {
    headers: { "content-type": "application/json", "cache-control": "no-store" },
  }));
};

const sameDownload = (manifest: OfflineAudioManifest, descriptor: DownloadDescriptor): boolean =>
  manifest.date === descriptor.date
  && manifest.translation === descriptor.translation
  && manifest.assetVersion === descriptor.assetVersion
  && manifest.items.length === descriptor.items.length
  && manifest.items.every((item, index) => item.url === descriptor.items[index]?.url);

const verifiedManifest = async (manifest: OfflineAudioManifest): Promise<OfflineAudioManifest> => {
  const cache = await caches.open(OFFLINE_AUDIO_CACHE);
  const items = await Promise.all(manifest.items.map(async (item) => {
    if (!item.complete) {
      await cache.delete(canonicalRequest(item.url));
      return { ...item, complete: false, storedBytes: 0 };
    }
    const response = await cache.match(canonicalRequest(item.url));
    if (!response) return { ...item, complete: false, storedBytes: 0 };
    const length = Number(response.headers.get("content-length"));
    if (!response.ok || length !== item.expectedBytes || length !== item.storedBytes) {
      await cache.delete(canonicalRequest(item.url));
      return { ...item, complete: false, storedBytes: 0 };
    }
    return item;
  }));
  const storedBytes = items.reduce((sum, item) => sum + item.storedBytes, 0);
  const complete = items.length > 0 && items.every((item) => item.complete);
  return { ...manifest, items, storedBytes, complete };
};

const descriptorFor = (
  date: string,
  dateLabel: string,
  translation: Translation,
  readings: Reading[],
): DownloadDescriptor | null => {
  if (!date || readings.length === 0) return null;
  const items = readings.map((reading) => {
    const audio = reading.audio;
    if (!audio?.assetUrl || audio.translation !== translation.id) return null;
    const prefix = `/api/audio/${AUDIO_ASSET_VERSION}/${translation.id}/`;
    if (!audio.assetUrl.startsWith(prefix)) return null;
    return { url: audio.assetUrl, reference: reading.reference };
  });
  if (items.some((item) => item === null)) return null;
  return {
    date,
    dateLabel,
    translation: translation.id,
    translationName: translation.name,
    assetVersion: AUDIO_ASSET_VERSION,
    items: items as DownloadDescriptor["items"],
  };
};

const headLength = async (url: string, signal: AbortSignal): Promise<number> => {
  const response = await fetch(url, { method: "HEAD", cache: "no-store", signal });
  const length = Number(response.headers.get("content-length"));
  if (!response.ok || !Number.isSafeInteger(length) || length <= 0) {
    throw new Error("Audio size unavailable");
  }
  return length;
};

const canStore = async (required: number, reclaimable: number): Promise<boolean | null> => {
  if (!navigator.storage?.estimate) return null;
  const estimate = await navigator.storage.estimate();
  if (!Number.isFinite(estimate.quota) || !Number.isFinite(estimate.usage)) return null;
  const free = Math.max(0, estimate.quota! - estimate.usage! + reclaimable);
  return free >= required + Math.max(QUOTA_RESERVE_BYTES, Math.ceil(required * 0.1));
};

const workerSupportsOfflineAudio = async (): Promise<boolean> => {
  if (!("serviceWorker" in navigator) || !navigator.serviceWorker.controller) return false;
  return new Promise<boolean>((resolve) => {
    const channel = new MessageChannel();
    const timer = window.setTimeout(() => resolve(false), 1200);
    channel.port1.onmessage = (event) => {
      clearTimeout(timer);
      resolve(event.data?.type === "offline-audio-capability"
        && event.data?.schema === MANIFEST_SCHEMA
        && event.data?.assetVersion === AUDIO_ASSET_VERSION);
    };
    navigator.serviceWorker.controller!.postMessage({ type: "offline-audio-capability" }, [channel.port2]);
  });
};

export function createOfflineAudioDownloads(elements: OfflineAudioElements) {
  let descriptor: DownloadDescriptor | null = null;
  let manifest: OfflineAudioManifest | null = null;
  let state: OfflineAudioState = "unavailable";
  let controller: AbortController | null = null;
  let detail = "";
  let syncVersion = 0;
  let workerReady = false;
  let lifecycleEpoch = 0;
  let operationFinished: Promise<void> = Promise.resolve();

  const beginOperation = (): { controller: AbortController; epoch: number; finish: () => void } => {
    const operationController = new AbortController();
    let finish = (): void => undefined;
    operationFinished = new Promise<void>((resolve) => { finish = resolve; });
    controller = operationController;
    return { controller: operationController, epoch: lifecycleEpoch, finish };
  };

  const completedCount = (): number => manifest?.items.filter((item) => item.complete).length ?? 0;
  const activeCount = (): number => descriptor?.items.length ?? 0;

  const render = (): void => {
    elements.root.dataset.state = state;
    elements.progress.hidden = state !== "downloading";
    elements.progress.max = manifest?.expectedBytes || 1;
    elements.progress.value = manifest?.storedBytes || 0;
    elements.primary.hidden = false;
    elements.secondary.hidden = true;
    elements.primary.disabled = state === "unavailable" || state === "estimating" || state === "downloading";

    if (state === "unavailable") {
      elements.summary.textContent = "Today’s audio cannot be downloaded";
      elements.detail.textContent = detail || "Every chapter needs an available recording.";
      elements.primary.textContent = "Download unavailable";
    } else if (state === "idle") {
      elements.summary.textContent = "Listen without a connection";
      elements.detail.textContent = `Check the size, then download today’s ${chapterCountLabel(activeCount())}.`;
      elements.primary.textContent = "Download today’s audio";
    } else if (state === "estimating") {
      elements.summary.textContent = "Checking download size…";
      elements.detail.textContent = "Nothing downloads until you confirm.";
      elements.primary.textContent = "Checking…";
    } else if (state === "confirm" && manifest) {
      elements.summary.textContent = `${formatBytes(manifest.expectedBytes)} for ${chapterCountLabel(manifest.items.length)}`;
      elements.detail.textContent = "This replaces any previously downloaded day on this device.";
      elements.primary.textContent = `Download ${formatBytes(manifest.expectedBytes)}`;
      elements.secondary.hidden = false;
      elements.secondary.textContent = "Cancel";
    } else if (state === "downloading" && manifest) {
      elements.summary.textContent = `Downloading ${completedCount()} of ${manifest.items.length}`;
      elements.detail.textContent = `${formatBytes(manifest.storedBytes)} of ${formatBytes(manifest.expectedBytes)}`;
      elements.primary.textContent = "Downloading…";
      elements.secondary.hidden = false;
      elements.secondary.textContent = "Cancel download";
    } else if (state === "partial" && manifest) {
      elements.summary.textContent = `${completedCount()} of ${chapterCountLabel(manifest.items.length)} downloaded`;
      elements.detail.textContent = detail || "Retry the remaining chapters when you have a connection.";
      elements.primary.textContent = "Retry remaining";
      elements.secondary.hidden = false;
      elements.secondary.textContent = "Delete download";
    } else if (state === "complete" && manifest) {
      elements.summary.textContent = "Today’s audio is downloaded";
      elements.detail.textContent = `${manifest.dateLabel} · ${manifest.translationName} · ${formatBytes(manifest.storedBytes)}`;
      elements.primary.hidden = true;
      elements.secondary.hidden = false;
      elements.secondary.textContent = "Delete download";
    } else if (state === "stale" && manifest) {
      elements.summary.textContent = manifest.complete
        ? `${manifest.dateLabel} is downloaded`
        : `${completedCount()} of ${chapterCountLabel(manifest.items.length)} saved from ${manifest.dateLabel}`;
      elements.detail.textContent = `${manifest.translationName} · ${formatBytes(manifest.storedBytes)}. Downloading today will replace ${manifest.complete ? "it" : "this incomplete download"}.`;
      elements.primary.textContent = "Download today’s audio";
      elements.secondary.hidden = false;
      elements.secondary.textContent = "Delete old download";
    } else {
      elements.summary.textContent = "Audio download could not continue";
      elements.detail.textContent = detail || "Try again when you have a connection.";
      elements.primary.textContent = "Try again";
      if (manifest?.storedBytes) {
        elements.secondary.hidden = false;
        elements.secondary.textContent = "Delete download";
      }
    }
  };

  const refresh = async (epoch = lifecycleEpoch): Promise<void> => {
    let loaded = await readManifest();
    if (epoch !== lifecycleEpoch) return;
    if (loaded) {
      const verified = await verifiedManifest(loaded);
      if (epoch !== lifecycleEpoch) return;
      if (JSON.stringify(verified) !== JSON.stringify(loaded)) await writeManifest(verified);
      if (epoch !== lifecycleEpoch) return;
      loaded = verified;
    }
    manifest = loaded;
    if (!descriptor || !workerReady) {
      state = "unavailable";
    } else if (!manifest) {
      state = "idle";
    } else if (!sameDownload(manifest, descriptor)) {
      state = "stale";
    } else {
      state = manifest.complete ? "complete" : "partial";
    }
    render();
  };

  const estimate = async (): Promise<void> => {
    if (!descriptor || controller) return;
    const estimatedDescriptor = descriptor;
    const reclaimable = manifest?.storedBytes ?? 0;
    const operation = beginOperation();
    state = "estimating";
    detail = "";
    render();
    try {
      const lengths = await Promise.all(estimatedDescriptor.items.map((item) => headLength(item.url, operation.controller.signal)));
      const expectedBytes = lengths.reduce((sum, bytes) => sum + bytes, 0);
      const enough = await canStore(expectedBytes, reclaimable);
      if (operation.controller.signal.aborted || operation.epoch !== lifecycleEpoch) return;
      if (enough === false) {
        state = "error";
        detail = `This device does not have enough free storage for ${formatBytes(expectedBytes)}.`;
        return;
      }
      manifest = {
        schema: MANIFEST_SCHEMA,
        ...estimatedDescriptor,
        expectedBytes,
        storedBytes: 0,
        complete: false,
        items: estimatedDescriptor.items.map((item, index) => ({
          ...item,
          expectedBytes: lengths[index],
          storedBytes: 0,
          complete: false,
        })),
      };
      state = "confirm";
      detail = enough === null ? "Your browser did not report a storage limit." : "";
    } catch (error) {
      if (operation.epoch !== lifecycleEpoch) return;
      if ((error as Error).name === "AbortError") state = manifest ? "stale" : "idle";
      else {
        state = "error";
        detail = "The download size could not be checked. Check your connection and try again.";
      }
    } finally {
      if (controller === operation.controller) controller = null;
      operation.finish();
      if (operation.epoch === lifecycleEpoch) render();
    }
  };

  const download = async (): Promise<void> => {
    if (!descriptor || !manifest || controller) return;
    const downloadDescriptor = descriptor;
    const workingManifest = manifest;
    const operation = beginOperation();
    state = "downloading";
    detail = "";
    render();
    let failures = 0;
    try {
      const retrying = sameDownload(workingManifest, downloadDescriptor) && workingManifest.storedBytes > 0;
      if (!retrying) {
        await caches.delete(OFFLINE_AUDIO_CACHE);
        if (operation.epoch !== lifecycleEpoch) return;
        await writeManifest(workingManifest);
        if (operation.epoch !== lifecycleEpoch) return;
      }
      const cache = await caches.open(OFFLINE_AUDIO_CACHE);
      if (operation.epoch !== lifecycleEpoch) return;
      for (let index = 0; index < workingManifest.items.length; index += 1) {
        const item = workingManifest.items[index];
        if (item.complete) continue;
        if (operation.controller.signal.aborted) break;
        try {
          const response = await fetch(item.url, { cache: "no-store", signal: operation.controller.signal });
          if (!response.ok || response.status !== 200) throw new Error("Audio unavailable");
          const bytes = await response.arrayBuffer();
          if (operation.epoch !== lifecycleEpoch) return;
          if (bytes.byteLength !== item.expectedBytes) throw new Error("Audio size changed");
          const headers = new Headers(response.headers);
          headers.set("content-length", String(bytes.byteLength));
          headers.set("content-type", headers.get("content-type") || "audio/mpeg");
          headers.set("x-offline-audio-date", downloadDescriptor.date);
          headers.set("x-offline-audio-translation", downloadDescriptor.translation);
          headers.set("x-offline-audio-version", downloadDescriptor.assetVersion);
          await cache.put(canonicalRequest(item.url), new Response(bytes, { status: 200, headers }));
          if (operation.epoch !== lifecycleEpoch) {
            await cache.delete(canonicalRequest(item.url));
            return;
          }
          workingManifest.items[index] = { ...item, storedBytes: bytes.byteLength, complete: true };
          workingManifest.storedBytes = workingManifest.items.reduce((sum, entry) => sum + entry.storedBytes, 0);
          await writeManifest(workingManifest);
          if (operation.epoch !== lifecycleEpoch) return;
          manifest = workingManifest;
          render();
        } catch (error) {
          if ((error as Error).name === "AbortError") break;
          if ((error as DOMException).name === "QuotaExceededError") throw error;
          failures += 1;
          // One bad object must not discard nine good ones. Continue, then
          // leave an exact partial manifest for the explicit retry action.
        }
      }
      if (operation.epoch !== lifecycleEpoch) return;
      workingManifest.complete = workingManifest.items.every((item) => item.complete);
      await writeManifest(workingManifest);
      if (operation.epoch !== lifecycleEpoch) return;
      manifest = workingManifest;
      if (workingManifest.complete) {
        state = "complete";
      } else {
        state = "partial";
        detail = operation.controller.signal.aborted
          ? "Download cancelled. Completed chapters are kept for retry or removal."
          : failures > 0
            ? `${failures} ${failures === 1 ? "chapter" : "chapters"} failed. Retry when you have a connection.`
            : "Retry the remaining chapters when you have a connection.";
      }
    } catch (error) {
      if (operation.epoch !== lifecycleEpoch) return;
      state = "partial";
      detail = (error as DOMException).name === "QuotaExceededError"
        ? "Storage filled up. Completed chapters are kept and the partial download can be removed."
        : "Download stopped. Completed chapters are kept for retry or removal.";
      await writeManifest(workingManifest).catch(() => undefined);
      manifest = workingManifest;
    } finally {
      if (controller === operation.controller) controller = null;
      operation.finish();
      if (operation.epoch === lifecycleEpoch) render();
    }
  };

  const remove = async (): Promise<void> => {
    const epoch = ++lifecycleEpoch;
    controller?.abort();
    await operationFinished;
    if (epoch !== lifecycleEpoch) return;
    await caches.delete(OFFLINE_AUDIO_CACHE);
    manifest = null;
    detail = "Download removed. Reading snapshots and app files were kept.";
    state = descriptor && workerReady ? "idle" : "unavailable";
    render();
  };

  elements.primary.addEventListener("click", () => {
    if (state === "confirm" || state === "partial") void download();
    else if (state === "idle" || state === "stale" || state === "error") void estimate();
  });
  elements.secondary.addEventListener("click", () => {
    if (state === "estimating" || state === "confirm" || state === "downloading") {
      controller?.abort();
      if (state === "confirm") void refresh();
      return;
    }
    void remove();
  });

  const sync = async (date: string, dateLabel: string, translation: Translation, readings: Reading[]): Promise<void> => {
    const version = ++syncVersion;
    const epoch = ++lifecycleEpoch;
    controller?.abort();
    await operationFinished;
    if (version !== syncVersion || epoch !== lifecycleEpoch) return;
    descriptor = descriptorFor(date, dateLabel, translation, readings);
    detail = descriptor ? "" : "Every chapter needs an available recording in the selected translation.";
    const supported = descriptor ? await workerSupportsOfflineAudio() : true;
    if (version !== syncVersion || epoch !== lifecycleEpoch) return;
    workerReady = supported;
    if (descriptor && !workerReady) {
      detail = "Refresh once to finish updating the offline audio player.";
    }
    await refresh(epoch);
  };

  navigator.serviceWorker?.addEventListener("controllerchange", () => {
    void (async () => {
      if (controller) return;
      const epoch = lifecycleEpoch;
      const supported = await workerSupportsOfflineAudio();
      if (controller || epoch !== lifecycleEpoch) return;
      workerReady = supported;
      if (workerReady) detail = "";
      await refresh(epoch);
    })();
  });

  render();
  return { sync, refresh, state: () => state };
}
