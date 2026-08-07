import { createHash, randomUUID } from "node:crypto";
import { createReadStream } from "node:fs";
import { lstat, mkdir, open, readdir, realpath, rename, rm } from "node:fs/promises";
import { basename, dirname, relative, resolve, sep } from "node:path";
import { spawn } from "node:child_process";
import { audioObjectKey } from "../src/audio.ts";
import { LISTS } from "../src/plan.ts";

export const EXPECTED_CHAPTERS = 1_189;
export const DURATION_TOLERANCE_SECONDS = 0.1;
export const MAX_CONTAINER_OVERHEAD_BYTES = 4_096;
export const STALE_ATOMIC_TEMP_MS = 5 * 60 * 1_000;
export const CANONICAL_AUDIO = Object.freeze({
  container: "mp3",
  codec: "mp3",
  encoder: "libmp3lame",
  channels: 1,
  channelLayout: "mono",
  sampleRate: 48_000,
  bitrateMode: "cbr",
  bitrate: 32_000,
  frameBytes: 96,
  ffmpegArguments: [
    "-map_metadata", "-1", "-vn", "-map", "0:a:0", "-codec:a", "libmp3lame",
    "-b:a", "32k", "-ar", "48000", "-ac", "1", "-write_xing", "1", "-id3v2_version", "4",
  ],
});

const pad = (value) => String(value).padStart(3, "0");
export const compareKeys = (left, right) => left < right ? -1 : left > right ? 1 : 0;

export function expectedBsbFiles() {
  const unique = new Map();
  for (const { bookCode, chapter } of LISTS.flatMap((list) => list.chapters)) {
    const key = audioObjectKey("bsb", bookCode, chapter);
    if (!key) throw new Error(`Missing BSB object mapping for ${bookCode} ${chapter}`);
    unique.set(key, { key, bookCode, chapter, relativePath: `${bookCode}/${pad(chapter)}.mp3` });
  }
  const files = [...unique.values()].sort((left, right) => compareKeys(left.key, right.key));
  if (files.length !== EXPECTED_CHAPTERS) {
    throw new Error(`Expected ${EXPECTED_CHAPTERS} unique BSB chapters, found ${files.length}`);
  }
  return files;
}

export function run(command, arguments_, { stdout = "capture" } = {}) {
  return new Promise((resolveRun, rejectRun) => {
    const child = spawn(command, arguments_, {
      shell: false,
      stdio: ["ignore", stdout === "ignore" ? "ignore" : "pipe", "pipe"],
    });
    let output = "";
    let errorOutput = "";
    child.stdout?.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout?.on("data", (chunk) => { output += chunk; });
    child.stderr.on("data", (chunk) => { errorOutput += chunk; });
    child.on("error", rejectRun);
    child.on("exit", (code, signal) => {
      if (code === 0) return resolveRun(output);
      rejectRun(new Error(`${command} exited ${code ?? `on ${signal}`}: ${errorOutput.trim()}`));
    });
  });
}

export async function sha256(file) {
  const digest = createHash("sha256");
  for await (const chunk of createReadStream(file)) digest.update(chunk);
  return digest.digest("hex");
}

async function inspectMp3Headers(file) {
  const handle = await open(file, "r");
  try {
    const header = Buffer.alloc(10);
    const { bytesRead } = await handle.read(header, 0, header.length, 0);
    let id3Version = null;
    let firstFrameOffset = 0;
    if (bytesRead === header.length && header.subarray(0, 3).toString("ascii") === "ID3") {
      id3Version = header[3];
      const tagSize = ((header[6] & 0x7f) << 21) | ((header[7] & 0x7f) << 14) |
        ((header[8] & 0x7f) << 7) | (header[9] & 0x7f);
      firstFrameOffset = 10 + tagSize + ((header[5] & 0x10) === 0x10 ? 10 : 0);
    }
    const frame = Buffer.alloc(4_096);
    const frameRead = await handle.read(frame, 0, frame.length, firstFrameOffset);
    const bytes = frame.subarray(0, frameRead.bytesRead);
    let frameStart = -1;
    for (let index = 0; index < bytes.length - 4; index += 1) {
      const version = (bytes[index + 1] >> 3) & 0x03;
      const layer = (bytes[index + 1] >> 1) & 0x03;
      const bitrateIndex = (bytes[index + 2] >> 4) & 0x0f;
      const sampleRateIndex = (bytes[index + 2] >> 2) & 0x03;
      if (bytes[index] === 0xff && (bytes[index + 1] & 0xe0) === 0xe0 &&
          version !== 1 && layer !== 0 && bitrateIndex !== 0 && bitrateIndex !== 15 && sampleRateIndex !== 3) {
        frameStart = index;
        break;
      }
    }
    let xingHeader = null;
    if (frameStart >= 0) {
      const version = (bytes[frameStart + 1] >> 3) & 0x03;
      const hasCrc = (bytes[frameStart + 1] & 0x01) === 0;
      const mono = ((bytes[frameStart + 3] >> 6) & 0x03) === 0x03;
      const sideInformationBytes = version === 3 ? (mono ? 17 : 32) : (mono ? 9 : 17);
      const markerOffset = frameStart + 4 + (hasCrc ? 2 : 0) + sideInformationBytes;
      const marker = bytes.subarray(markerOffset, markerOffset + 4).toString("ascii");
      if (marker === "Xing" || marker === "Info") xingHeader = marker;
    }
    return { id3Version, xingHeader };
  } finally {
    await handle.close();
  }
}

export async function inspectAudio(file, {
  ffmpeg = "ffmpeg",
  ffprobe = "ffprobe",
  decode = true,
  hash = true,
  packets = true,
} = {}) {
  const details = await lstat(file);
  if (!details.isFile() || details.isSymbolicLink() || details.size === 0) throw new Error(`Empty or invalid audio file: ${file}`);
  const raw = await run(ffprobe, [
    "-v", "error", "-show_streams", "-show_format", "-of", "json", file,
  ]);
  let probe;
  try { probe = JSON.parse(raw); } catch { throw new Error(`ffprobe returned invalid JSON for ${file}`); }
  if (decode) {
    await run(ffmpeg, [
      "-nostdin", "-hide_banner", "-loglevel", "error", "-xerror", "-i", file,
      "-map", "0:a:0", "-f", "null", "-",
    ], { stdout: "ignore" });
  }
  let packetSizes = [];
  if (packets) {
    const packetOutput = await run(ffprobe, [
      "-v", "error", "-select_streams", "a:0", "-read_intervals", "%+#64",
      "-show_packets", "-show_entries", "packet=size", "-of", "csv=p=0", file,
    ]);
    packetSizes = [...new Set(packetOutput.split(/\r?\n/).filter((line) => line.trim() !== "")
      .map((line) => Number(line.split(",", 1)[0]))
      .filter(Number.isFinite))].sort((a, b) => a - b);
  }
  const streams = Array.isArray(probe.streams) ? probe.streams : [];
  const stream = streams.find((candidate) => candidate.codec_type === "audio") ?? null;
  const format = probe.format ?? {};
  const durationSeconds = Number(format.duration ?? stream?.duration);
  const headers = await inspectMp3Headers(file);
  return {
    bytes: details.size,
    sha256: hash ? await sha256(file) : null,
    durationSeconds,
    format: String(format.format_name ?? ""),
    formatBitrate: Number(format.bit_rate),
    encoderTag: format.tags?.encoder ?? null,
    streamCount: streams.length,
    codec: stream?.codec_name ?? null,
    sampleRate: Number(stream?.sample_rate),
    channels: Number(stream?.channels),
    channelLayout: stream?.channel_layout ?? null,
    bitrate: Number(stream?.bit_rate),
    startTimeSeconds: Number(stream?.start_time ?? format.start_time),
    packetSizes,
    id3Version: headers.id3Version,
    xingHeader: headers.xingHeader,
    containerOverheadBytes: Number.isFinite(durationSeconds)
      ? details.size - (durationSeconds * CANONICAL_AUDIO.bitrate / 8)
      : Number.NaN,
  };
}

export function canonicalIssues(audio) {
  const issues = [];
  if (!audio.format.split(",").includes(CANONICAL_AUDIO.container)) issues.push(`container=${audio.format}`);
  if (audio.streamCount !== 1) issues.push(`streams=${audio.streamCount}`);
  if (audio.codec !== CANONICAL_AUDIO.codec) issues.push(`codec=${audio.codec}`);
  if (audio.channels !== CANONICAL_AUDIO.channels) issues.push(`channels=${audio.channels}`);
  if (audio.channelLayout !== CANONICAL_AUDIO.channelLayout) issues.push(`layout=${audio.channelLayout}`);
  if (audio.sampleRate !== CANONICAL_AUDIO.sampleRate) issues.push(`sampleRate=${audio.sampleRate}`);
  if (audio.bitrate !== CANONICAL_AUDIO.bitrate) issues.push(`bitrate=${audio.bitrate}`);
  if (audio.id3Version !== 4) issues.push(`id3Version=${audio.id3Version ?? "none"}`);
  if (!["Xing", "Info"].includes(audio.xingHeader)) issues.push(`xingHeader=${audio.xingHeader ?? "none"}`);
  if (audio.packetSizes.length !== 1 || audio.packetSizes[0] !== CANONICAL_AUDIO.frameBytes) {
    issues.push(`packetSizes=${audio.packetSizes.join(",") || "none"}`);
  }
  if (!Number.isFinite(audio.durationSeconds) || audio.durationSeconds <= 0) issues.push("duration=invalid");
  if (!Number.isFinite(audio.containerOverheadBytes) || audio.containerOverheadBytes > MAX_CONTAINER_OVERHEAD_BYTES) {
    issues.push(`containerOverheadBytes=${audio.containerOverheadBytes}`);
  }
  const maximumFormatBitrate = Number.isFinite(audio.durationSeconds) && audio.durationSeconds > 0
    ? CANONICAL_AUDIO.bitrate + (MAX_CONTAINER_OVERHEAD_BYTES * 8 / audio.durationSeconds)
    : Number.NaN;
  if (!Number.isFinite(audio.formatBitrate) || !Number.isFinite(maximumFormatBitrate) ||
      audio.formatBitrate > maximumFormatBitrate) {
    issues.push(`formatBitrate=${audio.formatBitrate}`);
  }
  return issues;
}

export function durationDelta(source, output) {
  return Math.abs(source.durationSeconds - output.durationSeconds);
}

export function outputIssues(source, output, tolerance = DURATION_TOLERANCE_SECONDS) {
  const issues = canonicalIssues(output);
  const delta = durationDelta(source, output);
  if (!Number.isFinite(source.durationSeconds) || source.durationSeconds <= 0) issues.push("sourceDuration=invalid");
  if (!Number.isFinite(delta) || delta > tolerance) issues.push(`durationDelta=${delta}`);
  return issues;
}

export async function transcodeAudio(source, output, {
  ffmpeg = "ffmpeg",
  ffprobe = "ffprobe",
  tolerance = DURATION_TOLERANCE_SECONDS,
} = {}) {
  await mkdir(dirname(output), { recursive: true });
  const temporary = `${output}.transcoding`;
  // This path is fully derived from one expected stage key. Removing only this
  // exact scratch file makes an interrupted run safely resumable.
  await rm(temporary, { force: true });
  try {
    await run(ffmpeg, [
      "-nostdin", "-hide_banner", "-loglevel", "error", "-y", "-i", source,
      ...CANONICAL_AUDIO.ffmpegArguments, "-f", "mp3", temporary,
    ], { stdout: "ignore" });
    const [sourceAudio, outputAudio] = await Promise.all([
      inspectAudio(source, { ffmpeg, ffprobe, packets: false }),
      inspectAudio(temporary, { ffmpeg, ffprobe }),
    ]);
    const issues = outputIssues(sourceAudio, outputAudio, tolerance);
    if (issues.length) throw new Error(`Transcoded output failed validation: ${issues.join("; ")}`);
    const durableOutput = await open(temporary, "r");
    try { await durableOutput.sync(); } finally { await durableOutput.close(); }
    await rename(temporary, output);
    const outputDirectory = await open(dirname(output), "r");
    try { await outputDirectory.sync(); } catch (error) {
      if (!["EINVAL", "ENOTSUP"].includes(error.code)) throw error;
    } finally {
      await outputDirectory.close();
    }
    return { source: sourceAudio, output: outputAudio, durationDeltaSeconds: durationDelta(sourceAudio, outputAudio) };
  } catch (error) {
    await rm(temporary, { force: true });
    throw error;
  }
}

const normalizedRelative = (root, file) => relative(root, file).split(sep).join("/");

async function walk(root, current = root) {
  let entries;
  try { entries = await readdir(current, { withFileTypes: true }); } catch (error) {
    if (error.code === "ENOENT") return [];
    throw error;
  }
  const found = [];
  for (const entry of entries) {
    const path = resolve(current, entry.name);
    if (entry.isDirectory()) found.push(...await walk(root, path));
    else found.push({ path: normalizedRelative(root, path), regularFile: entry.isFile() });
  }
  return found;
}

export async function unexpectedStageFiles(stage, expectedFiles, { allowScratch = true } = {}) {
  const expected = new Set(expectedFiles.map(({ relativePath }) => relativePath));
  const expectedScratch = new Set([...expected].map((path) => `${path}.transcoding`));
  return (await walk(stage))
    .filter((entry) => !entry.regularFile || (!expected.has(entry.path) && !(allowScratch && expectedScratch.has(entry.path))))
    .map((entry) => entry.path)
    .sort();
}

export async function assertSafePaths(source, stage, manifest, checkpoint = null) {
  const canonicalTarget = async (value) => {
    let existing = resolve(value);
    const missing = [];
    while (true) {
      try {
        const details = await lstat(existing);
        if (details.isSymbolicLink()) throw new Error(`Refusing symlink path component: ${existing}`);
        return resolve(await realpath(existing), ...missing);
      } catch (error) {
        if (error.code !== "ENOENT") throw error;
        const parent = dirname(existing);
        if (parent === existing) throw error;
        missing.unshift(basename(existing));
        existing = parent;
      }
    }
  };
  const sourcePath = await canonicalTarget(source);
  const stagePath = await canonicalTarget(stage);
  const manifestPath = await canonicalTarget(manifest);
  const checkpointPath = checkpoint === null ? null : await canonicalTarget(checkpoint);
  const root = resolve(sep);
  if (sourcePath === stagePath) throw new Error("Source and stage directories must differ");
  if ([root, process.env.HOME].includes(stagePath)) throw new Error(`Refusing unsafe stage directory: ${stagePath}`);
  if (stagePath.startsWith(`${sourcePath}${sep}`) || sourcePath.startsWith(`${stagePath}${sep}`)) {
    throw new Error("Source and stage directories must not contain one another");
  }
  const inside = (parent, candidate) => candidate === parent || candidate.startsWith(`${parent}${sep}`);
  for (const [label, controlPath] of [["Manifest", manifestPath], ["Checkpoint", checkpointPath]]) {
    if (controlPath === null) continue;
    if (inside(stagePath, controlPath) || inside(sourcePath, controlPath)) {
      throw new Error(`${label} must live outside the source and staged audio directories`);
    }
  }
  if (checkpointPath !== null && checkpointPath === manifestPath) {
    throw new Error("Manifest and checkpoint paths must differ");
  }
  const sourceDetails = await lstat(sourcePath);
  if (!sourceDetails.isDirectory() || sourceDetails.isSymbolicLink()) throw new Error("Source must be a real directory");
  try {
    const stageDetails = await lstat(stagePath);
    if (!stageDetails.isDirectory() || stageDetails.isSymbolicLink()) throw new Error("Stage must be a real directory");
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
  return { source: sourcePath, stage: stagePath, manifest: manifestPath, checkpoint: checkpointPath };
}

export async function atomicWriteJson(file, value) {
  const parent = dirname(file);
  await mkdir(parent, { recursive: true });
  const prefix = `.${basename(file)}.`;
  const now = Date.now();
  for (const entry of await readdir(parent, { withFileTypes: true })) {
    if (!entry.isFile() || !entry.name.startsWith(prefix) || !entry.name.endsWith(".tmp")) continue;
    const stale = resolve(parent, entry.name);
    const details = await lstat(stale);
    if (now - details.mtimeMs >= STALE_ATOMIC_TEMP_MS) await rm(stale, { force: true });
  }
  const temporary = resolve(parent, `${prefix}${process.pid}.${randomUUID()}.tmp`);
  const handle = await open(temporary, "wx", 0o600);
  try {
    await handle.writeFile(`${JSON.stringify(value, null, 2)}\n`);
    await handle.sync();
  } finally {
    await handle.close();
  }
  try {
    await rename(temporary, file);
    const directory = await open(parent, "r");
    try { await directory.sync(); } catch (error) {
      if (!["EINVAL", "ENOTSUP"].includes(error.code)) throw error;
    } finally {
      await directory.close();
    }
  } catch (error) {
    await rm(temporary, { force: true });
    throw error;
  }
}
