import { passageSources } from "../passages";
import { track } from "./analytics";
import { audioObjectKey, audioObjectKeyFromPublicUrl, audioPublicUrl } from "../audio";
import { scrollPage } from "./sheet";
import type { Reading } from "./shared";

type AudioElements = {
  audio: HTMLAudioElement;
  panel: HTMLElement;
  listen: HTMLButtonElement;
  toggle: HTMLButtonElement;
  reference: HTMLElement;
  context: HTMLElement;
  count: HTMLElement;
  credit: HTMLElement;
  chapters: HTMLButtonElement;
  queue: HTMLOListElement;
  queueMeta: HTMLElement;
  elapsed: HTMLElement;
  remaining: HTMLElement;
  seek: HTMLInputElement;
  back: HTMLButtonElement;
  forward: HTMLButtonElement;
  previous: HTMLButtonElement;
  next: HTMLButtonElement;
  rate: HTMLButtonElement;
  close: HTMLButtonElement;
  message: HTMLElement;
  status: HTMLElement;
};

type AudioPlayerOptions = {
  elements: AudioElements;
  readings: () => Reading[];
  current: () => number;
  showChapter: (index: number) => void;
  openQueue: () => void;
  closeQueue: () => void;
};

const SPEEDS = [1, 1.25, 1.5, 1.75, 2, 0.75];
export const AUDIO_POSITION_STORAGE_KEY = "read-the-bible-audio-positions";
const RATE_KEY = "read-the-bible-audio-rate";
const MAX_SAVED_POSITIONS = 30;
export const AUDIO_PREFETCH_THRESHOLD_SECONDS = 20;
export const AUDIO_PREFETCH_DEBUG_EVENT = "read-the-bible:audio-prefetch";

export type AudioPrefetchReason =
  | "not-playing"
  | "timing-unavailable"
  | "not-near-end"
  | "offline"
  | "save-data"
  | "no-next-chapter"
  | "already-requested"
  | "fetching"
  | "ready"
  | "failed"
  | "chapter-changed"
  | "unload";

export type AudioPrefetchCandidate = {
  currentIdentity: string;
  nextIdentity: string;
  url: string;
};

export type AudioPrefetchDebug = {
  reason: AudioPrefetchReason;
  url?: string;
};

type AudioPrefetchControllerOptions = {
  playback: () => { active: boolean; currentTime: number; duration: number };
  candidate: () => AudioPrefetchCandidate | null;
  online: () => boolean;
  saveData: () => boolean;
  request: (url: string, signal: AbortSignal) => Promise<void>;
  report?: (debug: AudioPrefetchDebug) => void;
  thresholdSeconds?: number;
};

export function createAudioPrefetchController(options: AudioPrefetchControllerOptions) {
  const attempted = new Set<string>();
  let active: { context: string; url: string; controller: AbortController } | null = null;
  let suspended = false;
  let debugContext: string | null = null;
  let lastDebug = "";

  const report = (debug: AudioPrefetchDebug): void => {
    const fingerprint = `${debug.reason}\n${debug.url ?? ""}`;
    if (fingerprint === lastDebug) return;
    lastDebug = fingerprint;
    options.report?.(debug);
  };

  const cancel = (reason: AudioPrefetchReason): void => {
    const url = active?.url;
    if (active) {
      const request = active;
      active = null;
      request.controller.abort();
    }
    debugContext = null;
    report({ reason, ...(url ? { url } : {}) });
  };

  const evaluate = (): void => {
    if (suspended) return;
    const playback = options.playback();
    if (!playback.active) {
      cancel("not-playing");
      return;
    }
    if (!Number.isFinite(playback.duration) || playback.duration <= 0
      || !Number.isFinite(playback.currentTime) || playback.currentTime < 0) {
      cancel("timing-unavailable");
      return;
    }
    const remaining = playback.duration - playback.currentTime;
    if (remaining < 0 || remaining > (options.thresholdSeconds ?? AUDIO_PREFETCH_THRESHOLD_SECONDS)) {
      cancel("not-near-end");
      return;
    }
    if (!options.online()) {
      cancel("offline");
      return;
    }
    if (options.saveData()) {
      cancel("save-data");
      return;
    }

    const candidate = options.candidate();
    if (!candidate) {
      cancel("no-next-chapter");
      return;
    }
    const context = `${candidate.currentIdentity}\n${candidate.nextIdentity}`;
    if (active?.context === context) return;
    if (active) cancel("chapter-changed");
    if (attempted.has(context)) {
      if (debugContext !== context) {
        debugContext = context;
        report({ reason: "already-requested", url: candidate.url });
      }
      return;
    }

    attempted.add(context);
    const controller = new AbortController();
    const request = { context, url: candidate.url, controller };
    active = request;
    debugContext = context;
    report({ reason: "fetching", url: candidate.url });
    void options.request(candidate.url, controller.signal).then(() => {
      if (active !== request || controller.signal.aborted) return;
      active = null;
      report({ reason: "ready", url: candidate.url });
    }).catch(() => {
      if (active !== request || controller.signal.aborted) return;
      active = null;
      // A preload is opportunistic. Normal media loading remains the only
      // user-facing error path and will retry the chapter when it is needed.
      report({ reason: "failed", url: candidate.url });
    });
  };

  const suspend = (reason: AudioPrefetchReason): void => {
    suspended = true;
    cancel(reason);
    // A replacement may return to the same queue (A → B → A). Attempts are
    // scoped to the installed queue, not the lifetime of the page.
    attempted.clear();
  };

  const resume = (): void => {
    suspended = false;
    evaluate();
  };

  return { evaluate, cancel, suspend, resume };
}

const publishAudioPrefetchDebug = (debug: AudioPrefetchDebug): void => {
  document.documentElement.dataset.audioPrefetch = debug.reason;
  dispatchEvent(new CustomEvent<AudioPrefetchDebug>(AUDIO_PREFETCH_DEBUG_EVENT, { detail: debug }));
};

const canonicalPositionKey = (value: string): string | null => {
  const match = value.match(/^([^/]+)\/([0-9A-Z]{3})\/(\d{3})\.mp3$/);
  if (!match) return null;
  const [, translation, bookCode, paddedChapter] = match;
  const key = audioObjectKey(translation, bookCode, Number(paddedChapter));
  return key === value ? key : null;
};

export const audioPositionIdentity = (
  reading: Pick<Reading, "bookCode" | "chapter" | "audio" | "sources">,
): string | null => {
  if (!reading.audio) return null;
  const sources = passageSources(reading);
  const source = sources[0];
  if (sources.length !== 1 || source.edition || source.fromVerse !== undefined || source.toVerse !== undefined) return null;
  return audioObjectKey(reading.audio.translation, source.bookCode, source.chapter);
};

export const audioPlaybackUrl = (
  reading: Pick<Reading, "bookCode" | "chapter" | "audio" | "sources">,
): string | null => {
  if (!reading.audio) return null;
  const identity = audioPositionIdentity(reading);
  // Device snapshots can predate assetUrl or carry the immediately previous
  // corpus namespace. A new shell derives the one current public URL from the
  // stable R2 identity, so device-first playback and #45 prefetch escape stale
  // edge/browser entries without waiting for network bootstrap. Keep payload
  // URLs only as a compatibility fallback for an identity we cannot derive.
  return identity ? audioPublicUrl(identity) : reading.audio.assetUrl ?? reading.audio.url;
};

export type AudioPositionStore = { positions: Map<string, number>; changed: boolean };

// The first audio release keyed positions by its raw URL. Normalize both that
// one legacy pathname and this corpus' versioned pathname to the R2 object key.
// Stable entries win collisions, and malformed or invented versions are not
// carried forward.
export function parseAudioPositionStore(raw: string | null): AudioPositionStore {
  const positions = new Map<string, number>();
  const stable: Array<readonly [string, number]> = [];
  let changed = false;
  let stored: unknown;

  try {
    stored = JSON.parse(raw ?? "{}");
  } catch {
    return { positions, changed: raw !== null };
  }
  if (!stored || typeof stored !== "object" || Array.isArray(stored)) {
    return { positions, changed: raw !== null };
  }

  for (const [storedKey, seconds] of Object.entries(stored)) {
    if (typeof seconds !== "number" || !Number.isFinite(seconds) || seconds <= 0) {
      changed = true;
      continue;
    }
    const canonical = canonicalPositionKey(storedKey);
    if (canonical) {
      stable.push([canonical, seconds]);
      continue;
    }
    const migrated = audioObjectKeyFromPublicUrl(storedKey);
    if (!migrated) {
      changed = true;
      continue;
    }
    changed = true;
    positions.set(migrated, seconds);
  }
  for (const [key, seconds] of stable) {
    positions.delete(key);
    positions.set(key, seconds);
  }
  return { positions, changed };
}

const timeLabel = (seconds: number): string => {
  if (!Number.isFinite(seconds) || seconds < 0) return "0:00";
  const whole = Math.floor(seconds);
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, "0")}`;
};

export const findPlayableReadingIndex = (
  list: Array<Pick<Reading, "audio">>,
  start: number,
  direction: 1 | -1,
): number | null => {
  for (let index = start; index >= 0 && index < list.length; index += direction) {
    if (list[index]?.audio) return index;
  }
  return null;
};

export function createReadingAudio({ elements: el, readings, current, showChapter, openQueue, closeQueue }: AudioPlayerOptions) {
  let loadedIndex: number | null = null;
  let loadedUrl = "";
  let loadedPositionKey = "";
  let requestedPlay = false;
  let queueGeneration = 0;
  let queueReady = true;
  const queueIdentity = (): string => readings().map((reading) =>
    audioPositionIdentity(reading) ?? `unavailable:${reading.bookCode}:${reading.chapter}`
  ).join("\n");
  let renderedQueueIdentity = queueIdentity();
  // A thumb is on the scrubber. Held here rather than read off `:active`,
  // which a touch drag does not reliably report, and which is the difference
  // between the handle following the finger and it snapping back mid-drag.
  let scrubbing = false;
  const positionStore = (() => {
    try { return parseAudioPositionStore(localStorage.getItem(AUDIO_POSITION_STORAGE_KEY)); }
    catch { return { positions: new Map<string, number>(), changed: false }; }
  })();
  const positions = positionStore.positions;
  if (positionStore.changed) {
    try { localStorage.setItem(AUDIO_POSITION_STORAGE_KEY, JSON.stringify(Object.fromEntries(positions))); } catch { /* private mode */ }
  }

  const storedRate = (() => {
    try { return Number(localStorage.getItem(RATE_KEY)); } catch { return 1; }
  })();
  el.audio.playbackRate = SPEEDS.includes(storedRate) ? storedRate : 1;
  el.rate.textContent = `${el.audio.playbackRate}× speed`;
  el.rate.setAttribute("aria-label", `Playback speed ${el.audio.playbackRate} times. Press to change.`);

  const activeReading = (): Reading | null =>
    !queueReady || loadedIndex === null ? null : readings()[loadedIndex] ?? null;

  const currentQueue = (generation = queueGeneration): boolean =>
    queueReady && generation === queueGeneration;

  const isPlaying = (): boolean => !el.audio.paused && !el.audio.ended;

  type SaveDataConnection = EventTarget & { saveData?: boolean };
  const connection = (navigator as Navigator & { connection?: SaveDataConnection }).connection;
  const prefetch = createAudioPrefetchController({
    playback: () => ({
      active: isPlaying(),
      currentTime: el.audio.currentTime,
      duration: el.audio.duration,
    }),
    candidate: () => {
      if (loadedIndex === null) return null;
      const list = readings();
      const currentReading = list[loadedIndex];
      const nextIndex = findPlayableReadingIndex(list, loadedIndex + 1, 1);
      const nextReading = nextIndex === null ? null : list[nextIndex];
      if (!currentReading || !nextReading) return null;
      const currentIdentity = audioPositionIdentity(currentReading);
      const nextIdentity = audioPositionIdentity(nextReading);
      const url = audioPlaybackUrl(nextReading);
      return currentIdentity && nextIdentity && url
        ? { currentIdentity, nextIdentity, url }
        : null;
    },
    online: () => navigator.onLine,
    saveData: () => connection?.saveData === true,
    request: async (url, signal) => {
      // No Range header: consuming the complete response is intentional. It
      // guarantees one normal object fetch warms the edge and gives the
      // browser HTTP cache its best chance without relying on media-cache
      // sharing, which is inconsistent on iOS.
      const response = await fetch(url, { signal });
      if (!response.ok) throw new Error(`Audio preload returned ${response.status}`);
      await response.arrayBuffer();
    },
    report: publishAudioPrefetchDebug,
  });

  const announce = (message: string): void => {
    el.status.textContent = message;
  };

  const clearError = (): void => {
    el.message.hidden = true;
    el.message.textContent = "";
  };

  const showError = (message: string): void => {
    announce(message);
    el.message.textContent = message;
    el.message.hidden = false;
  };

  // The edition on the panel and the edition on the lock screen are the same
  // one line: the translation now playing, and the narrator only where there
  // is one to name.
  const creditLine = (audio: Reading["audio"]): string => {
    if (!audio) return "";
    return audio.reader ? `${audio.translationName} · ${audio.reader}` : audio.translationName;
  };

  const syncMediaSession = (reading: Reading): void => {
    if (!("mediaSession" in navigator)) return;
    const metadata: MediaMetadataInit = {
      title: reading.reference,
      album: `Read the Bible · ${reading.audio?.translationName ?? "Audio Bible"}`,
      artwork: [
        { src: "/icons/icon-192.png", sizes: "192x192", type: "image/png" },
        { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png" },
      ],
    };
    // Lock screens label this line "artist". A named narrator is the truest
    // thing to put there; without one, the edition itself is.
    const artist = reading.audio?.reader ?? reading.audio?.translationName;
    if (artist) metadata.artist = artist;
    navigator.mediaSession.metadata = new MediaMetadata(metadata);
  };

  const syncButtons = (): void => {
    const list = readings();
    const displayIndex = current();
    const playing = isPlaying();
    const loading = el.audio.dataset.loading === "true";

    // Which glyph the button shows follows what the audio is doing, not what
    // the panel is doing: a buffering pause mid-chapter must not flip the
    // button back to a play triangle.
    el.toggle.dataset.playing = String(playing);
    el.toggle.setAttribute("aria-label", playing ? "Pause audio" : "Play audio");
    el.toggle.disabled = !queueReady || loading;
    el.seek.disabled = !queueReady || el.seek.disabled;
    el.back.disabled = !queueReady;
    el.forward.disabled = !queueReady;
    el.rate.disabled = !queueReady;
    el.panel.dataset.state = loading ? "loading" : playing ? "playing" : "paused";

    el.listen.disabled = !queueReady || !list[displayIndex]?.audio;
    el.listen.setAttribute("aria-label", `Listen to today’s ${list.length} chapters, beginning with ${list[displayIndex]?.reference ?? "the current chapter"}`);
    el.chapters.disabled = !queueReady;
    el.chapters.setAttribute("aria-label", `Choose from today’s ${list.length} chapters`);
    el.queueMeta.textContent = loadedIndex === null ? `${list.length} chapters` : `${loadedIndex + 1} of ${list.length}`;

    el.previous.disabled = !queueReady || loadedIndex === null || findPlayableReadingIndex(list, loadedIndex - 1, -1) === null;
    el.next.disabled = !queueReady || loadedIndex === null || findPlayableReadingIndex(list, loadedIndex + 1, 1) === null;

    for (const button of Array.from(el.queue.querySelectorAll("button[data-index]")) as HTMLButtonElement[]) {
      const index = Number(button.dataset.index);
      button.disabled = !queueReady || !list[index]?.audio;
      const active = index === loadedIndex;
      button.setAttribute("aria-current", active ? "true" : "false");
      button.toggleAttribute("data-playing", active && playing);
      const state = button.querySelector(".audio-queue-state") as HTMLElement | null;
      if (state) state.textContent = button.disabled
        ? "Unavailable"
        : active ? (playing ? "Pause" : loading ? "Loading" : "Play") : "";
    }
  };

  const renderQueue = (): void => {
    el.queue.replaceChildren(...readings().map((reading, index) => {
      const item = document.createElement("li");
      const button = document.createElement("button");
      button.type = "button";
      button.dataset.index = String(index);
      button.disabled = !reading.audio;
      button.setAttribute("aria-label", reading.audio
        ? `Play ${reading.reference}, chapter ${index + 1} of ${readings().length}`
        : `${reading.reference}, audio unavailable`);

      const number = document.createElement("span");
      number.className = "audio-queue-number";
      number.textContent = String(index + 1).padStart(2, "0");

      const title = document.createElement("span");
      title.className = "audio-queue-title";
      const reference = document.createElement("strong");
      reference.textContent = reading.reference;
      const listName = document.createElement("small");
      listName.textContent = reading.trackName ?? reading.listName;
      title.appendChild(reference);
      title.appendChild(listName);

      const state = document.createElement("span");
      state.className = "audio-queue-state";
      if (!reading.audio) state.textContent = "Unavailable";
      button.appendChild(number);
      button.appendChild(title);
      button.appendChild(state);
      item.appendChild(button);
      return item;
    }));
    syncButtons();
  };

  // Where the scrubber and the two times are drawn, given a position. Split
  // out from syncProgress so a drag can repaint from the handle's own value
  // without touching the audio element.
  const paintPosition = (elapsed: number, duration: number): void => {
    const finite = Number.isFinite(duration) && duration > 0;
    el.seek.style.setProperty("--audio-progress", finite ? `${(elapsed / duration) * 100}%` : "0%");
    el.elapsed.textContent = timeLabel(elapsed);
    el.remaining.textContent = finite ? `−${timeLabel(Math.max(0, duration - elapsed))}` : "−0:00";
  };

  const syncProgress = (): void => {
    const duration = el.audio.duration;
    const elapsed = el.audio.currentTime;
    const finite = Number.isFinite(duration) && duration > 0;
    el.seek.disabled = !finite;
    el.seek.max = finite ? String(duration) : "1";
    if (scrubbing) return;
    el.seek.value = finite ? String(elapsed) : "0";
    paintPosition(elapsed, duration);

    if ("mediaSession" in navigator && finite && elapsed <= duration) {
      try {
        navigator.mediaSession.setPositionState({ duration, playbackRate: el.audio.playbackRate, position: elapsed });
      } catch { /* Some browsers expose Media Session before position state. */ }
    }
  };

  const savePosition = (): void => {
    if (!loadedPositionKey || !Number.isFinite(el.audio.currentTime)) return;
    // Re-insertion makes this the newest entry. A small rolling shelf is
    // enough to survive reloads without turning localStorage into a history of
    // every chapter the reader has ever heard.
    positions.delete(loadedPositionKey);
    if (el.audio.currentTime > 1) positions.set(loadedPositionKey, el.audio.currentTime);
    while (positions.size > MAX_SAVED_POSITIONS) positions.delete(positions.keys().next().value as string);
    try { localStorage.setItem(AUDIO_POSITION_STORAGE_KEY, JSON.stringify(Object.fromEntries(positions))); } catch { /* private mode */ }
  };

  const forgetPosition = (positionKey: string): void => {
    positions.delete(positionKey);
    try { localStorage.setItem(AUDIO_POSITION_STORAGE_KEY, JSON.stringify(Object.fromEntries(positions))); } catch { /* private mode */ }
  };

  const load = (index: number, generation = queueGeneration): Reading | null => {
    if (!currentQueue(generation)) return null;
    const reading = readings()[index];
    if (!reading?.audio) return null;
    const assetUrl = audioPlaybackUrl(reading);
    if (!assetUrl) return null;
    if (loadedIndex === index && loadedUrl === assetUrl) return reading;

    prefetch.cancel("chapter-changed");
    savePosition();
    loadedIndex = index;
    loadedUrl = assetUrl;
    loadedPositionKey = audioPositionIdentity(reading) ?? "";
    el.audio.dataset.loading = "true";
    el.audio.src = loadedUrl;
    el.audio.load();
    el.reference.textContent = reading.reference;
    el.context.textContent = reading.trackName ?? reading.listName;
    el.count.textContent = `${index + 1} of ${readings().length}`;
    el.credit.textContent = creditLine(reading.audio);
    el.panel.hidden = false;
    syncMediaSession(reading);
    syncProgress();
    syncButtons();
    return reading;
  };

  const play = async (index = current(), generation = queueGeneration): Promise<void> => {
    if (!currentQueue(generation)) return;
    const reading = load(index, generation);
    if (!reading) {
      showError("Audio is not available for this chapter.");
      return;
    }
    clearError();
    requestedPlay = true;
    try {
      await el.audio.play();
      // A resolved play() promise belongs to the queue that initiated it.
      // Teardown already stopped that queue; never let late completion mutate
      // a subsequently installed A → B → A queue.
      if (!currentQueue(generation)) return;
    } catch {
      if (!currentQueue(generation)) return;
      requestedPlay = false;
      el.audio.dataset.loading = "false";
      showError("Audio could not start. Check your connection and press play again.");
      syncButtons();
    }
  };

  const pause = (cancelPrefetch = true): void => {
    requestedPlay = false;
    // Abort synchronously. Some media implementations dispatch `pause`
    // later, which is long enough for a small near-end preload to settle.
    if (cancelPrefetch) prefetch.cancel("not-playing");
    el.audio.pause();
  };

  const dismiss = (announcement?: string, cancelPrefetch = true): void => {
    if (cancelPrefetch) prefetch.cancel("chapter-changed");
    savePosition();
    pause(cancelPrefetch);
    if ("mediaSession" in navigator) navigator.mediaSession.playbackState = "paused";
    el.audio.removeAttribute("src");
    el.audio.load();
    el.panel.hidden = true;
    loadedIndex = null;
    loadedUrl = "";
    loadedPositionKey = "";
    clearError();
    if (announcement) announce(announcement);
    syncButtons();
  };

  const toggle = (): void => {
    if (!queueReady) return;
    if (loadedIndex !== current()) {
      const target = readings()[current()]?.audio
        ? current()
        : findPlayableReadingIndex(readings(), current() + 1, 1)
          ?? findPlayableReadingIndex(readings(), current() - 1, -1);
      if (target !== null) void play(target);
    } else if (isPlaying()) {
      pause();
    } else {
      void play(loadedIndex ?? current());
    }
  };

  const enter = (): void => {
    if (!queueReady) return;
    const target = readings()[current()]?.audio
      ? current()
      : findPlayableReadingIndex(readings(), current() + 1, 1)
        ?? findPlayableReadingIndex(readings(), current() - 1, -1);
    if (target === null) return;
    el.panel.hidden = false;
    // Through the pin rather than the document, on the same principle as
    // everywhere else — though Listen lives on the page and not in a sheet, so
    // in practice nothing is pinned when this runs. showChapter scrolls too;
    // this is here because the panel is revealed first and the page under it
    // should already be at its top by then.
    scrollPage(0);
    showChapter(target);
    void play(target);
  };

  const move = (
    index: number,
    autoplay = isPlaying() || requestedPlay,
    generation = queueGeneration,
  ): void => {
    if (!currentQueue(generation)) return;
    if (index < 0 || index >= readings().length || !readings()[index]?.audio) return;
    showChapter(index);
    load(index, generation);
    if (autoplay) void play(index, generation);
  };

  const moveAdjacent = (direction: 1 | -1): void => {
    if (!queueReady) return;
    if (loadedIndex === null) return;
    const target = findPlayableReadingIndex(readings(), loadedIndex + direction, direction);
    if (target !== null) move(target, true);
  };

  const seekBy = (seconds: number): void => {
    if (!queueReady) return;
    if (!Number.isFinite(el.audio.duration)) return;
    el.audio.currentTime = Math.max(0, Math.min(el.audio.duration, el.audio.currentTime + seconds));
    prefetch.evaluate();
  };

  el.listen.addEventListener("click", () => { if (queueReady) track("audio_started", { chapters: readings().length }); });
  el.listen.addEventListener("click", enter);
  el.chapters.addEventListener("click", () => { if (queueReady) openQueue(); });
  el.toggle.addEventListener("click", toggle);
  el.back.addEventListener("click", () => seekBy(-15));
  el.forward.addEventListener("click", () => seekBy(15));
  el.previous.addEventListener("click", () => moveAdjacent(-1));
  el.next.addEventListener("click", () => moveAdjacent(1));
  el.queue.addEventListener("click", (event) => {
    if (!queueReady) return;
    const button = (event.target as HTMLElement).closest<HTMLButtonElement>("button[data-index]");
    if (!button) return;
    const index = Number(button.dataset.index);
    if (index === loadedIndex && isPlaying()) pause();
    else move(index, true);
    closeQueue();
  });

  // Seeking is committed when the finger lifts, not on every frame of the
  // drag: a chapter is streamed, and a seek per pixel would stall it. What
  // moves during the drag is the handle and the two times.
  const commitSeek = (): void => {
    if (!queueReady) return;
    if (!Number.isFinite(el.audio.duration)) return;
    el.audio.currentTime = Number(el.seek.value);
    prefetch.evaluate();
  };

  const endScrub = (): void => {
    if (!scrubbing) return;
    scrubbing = false;
    el.seek.removeAttribute("data-scrubbing");
    commitSeek();
    syncProgress();
  };

  el.seek.addEventListener("pointerdown", () => {
    if (el.seek.disabled) return;
    scrubbing = true;
    el.seek.setAttribute("data-scrubbing", "");
  });
  // On the window, because a drag routinely ends with the finger somewhere
  // else entirely — the point of a scrubber with a tall grab band is that it
  // keeps working once you have left it.
  addEventListener("pointerup", endScrub);
  addEventListener("pointercancel", endScrub);

  el.seek.addEventListener("input", () => {
    paintPosition(Number(el.seek.value), el.audio.duration);
    // A keypress or a tap on the track has no drag to wait for.
    if (!scrubbing) commitSeek();
  });
  el.seek.addEventListener("change", commitSeek);

  el.rate.addEventListener("click", () => {
    const index = SPEEDS.indexOf(el.audio.playbackRate);
    const next = SPEEDS[(index + 1) % SPEEDS.length];
    el.audio.playbackRate = next;
    el.rate.textContent = `${next}× speed`;
    el.rate.setAttribute("aria-label", `Playback speed ${next} times. Press to change.`);
    try { localStorage.setItem(RATE_KEY, String(next)); } catch { /* private mode */ }
    syncProgress();
  });

  el.close.addEventListener("click", () => {
    dismiss("Audio player closed.");
  });

  el.audio.addEventListener("loadstart", () => {
    if (!queueReady || loadedIndex === null) return;
    el.audio.dataset.loading = "true";
    syncButtons();
  });
  el.audio.addEventListener("loadedmetadata", () => {
    if (!queueReady || loadedIndex === null) return;
    el.audio.dataset.loading = "false";
    const saved = positions.get(loadedPositionKey) ?? 0;
    if (saved > 0 && saved < el.audio.duration - 2) el.audio.currentTime = saved;
    syncProgress();
    syncButtons();
    prefetch.evaluate();
  });
  el.audio.addEventListener("waiting", () => {
    if (!queueReady || loadedIndex === null) return;
    el.audio.dataset.loading = "true";
    syncButtons();
  });
  el.audio.addEventListener("canplay", () => {
    if (!queueReady || loadedIndex === null) return;
    el.audio.dataset.loading = "false";
    syncButtons();
  });
  el.audio.addEventListener("play", () => {
    if (!queueReady || loadedIndex === null) return;
    requestedPlay = false;
    el.audio.dataset.loading = "false";
    clearError();
    announce(`Playing ${activeReading()?.reference ?? "chapter"}.`);
    if ("mediaSession" in navigator) navigator.mediaSession.playbackState = "playing";
    syncButtons();
    prefetch.evaluate();
  });
  el.audio.addEventListener("pause", () => {
    if (!queueReady || loadedIndex === null) return;
    savePosition();
    if ("mediaSession" in navigator) navigator.mediaSession.playbackState = "paused";
    syncButtons();
    prefetch.evaluate();
  });
  el.audio.addEventListener("timeupdate", () => {
    if (!queueReady || loadedIndex === null) return;
    syncProgress();
    prefetch.evaluate();
  });
  el.audio.addEventListener("durationchange", () => {
    if (!queueReady || loadedIndex === null) return;
    syncProgress();
    prefetch.evaluate();
  });
  el.audio.addEventListener("ratechange", () => {
    if (queueReady && loadedIndex !== null) syncProgress();
  });
  el.audio.addEventListener("error", () => {
    if (!queueReady || loadedIndex === null) return;
    requestedPlay = false;
    el.audio.dataset.loading = "false";
    showError("This chapter’s audio could not be loaded. Check your connection and try again.");
    syncButtons();
  });
  el.audio.addEventListener("ended", () => {
    if (!queueReady || loadedIndex === null) return;
    const completedPositionKey = loadedPositionKey;
    const nextIndex = loadedIndex === null ? null : findPlayableReadingIndex(readings(), loadedIndex + 1, 1);
    if (nextIndex !== null) {
      move(nextIndex, true);
      // Loading the next chapter saves the outgoing element once more. Clear
      // the completed identity afterwards so it cannot consume a history slot.
      if (completedPositionKey) forgetPosition(completedPositionKey);
      return;
    }
    if (completedPositionKey) forgetPosition(completedPositionKey);
    requestedPlay = false;
    announce("Today’s listening is complete.");
    syncButtons();
  });
  addEventListener("online", prefetch.evaluate);
  addEventListener("offline", prefetch.evaluate);
  connection?.addEventListener("change", prefetch.evaluate);
  addEventListener("pagehide", () => {
    prefetch.cancel("unload");
    savePosition();
  });

  if ("mediaSession" in navigator) {
    const set = (action: MediaSessionAction, handler: MediaSessionActionHandler): void => {
      try { navigator.mediaSession.setActionHandler(action, handler); } catch { /* Unsupported action. */ }
    };
    set("play", () => { if (queueReady) void play(loadedIndex ?? current()); });
    set("pause", () => { if (queueReady) pause(); });
    set("seekbackward", (detail) => { if (queueReady) seekBy(-(detail.seekOffset || 15)); });
    set("seekforward", (detail) => { if (queueReady) seekBy(detail.seekOffset || 15); });
    set("seekto", (detail) => {
      if (queueReady && detail.seekTime !== undefined) {
        el.audio.currentTime = detail.seekTime;
        prefetch.evaluate();
      }
    });
    set("previoustrack", () => { if (queueReady) moveAdjacent(-1); });
    set("nexttrack", () => { if (queueReady) moveAdjacent(1); });
  }

  syncButtons();
  renderQueue();
  prefetch.evaluate();

  return {
    readingsWillChange(): void {
      // A plan or translation choice is authoritative before its network
      // payload returns. Stop both the opportunistic request and the media
      // element synchronously so the outgoing queue cannot advance or resume
      // while its replacement is in flight. savePosition() uses the stable
      // edition/book/chapter identity, so changing plans does not lose place.
      queueReady = false;
      queueGeneration += 1;
      prefetch.suspend("chapter-changed");
      dismiss(undefined, false);
    },
    chapterChanged(index: number): void {
      if (!queueReady) return;
      syncButtons();
      if (el.panel.hidden) return;
      if (!readings()[index]?.audio) {
        dismiss("Audio is not available for this translation.");
        return;
      }
      const autoplay = isPlaying() || requestedPlay;
      load(index);
      if (autoplay) void play(index);
    },
    readingsChanged(): void {
      const nextQueueIdentity = queueIdentity();
      if (nextQueueIdentity !== renderedQueueIdentity && loadedIndex !== null) {
        // Bootstrap-driven plan changes may replace the readings without the
        // preferences event's early readingsWillChange() signal.
        queueReady = false;
        queueGeneration += 1;
        prefetch.suspend("chapter-changed");
        dismiss(undefined, false);
      }
      renderedQueueIdentity = nextQueueIdentity;
      queueReady = true;
      renderQueue();
      syncButtons();
      if (el.panel.hidden) {
        prefetch.resume();
        return;
      }
      const index = Math.min(current(), readings().length - 1);
      if (!readings()[index]?.audio) {
        dismiss("Audio is not available for this translation.");
        prefetch.resume();
        return;
      }
      load(index);
      syncButtons();
      prefetch.resume();
    },
  };
}
