#!/usr/bin/env node
import { access, mkdir, readFile, rm } from "node:fs/promises";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  CANONICAL_AUDIO,
  DURATION_TOLERANCE_SECONDS,
  EXPECTED_CHAPTERS,
  assertSourceBinding,
  assertSafePaths,
  atomicWriteJson,
  compareKeys,
  corpusFilePath,
  durationDelta,
  expectedBsbFiles,
  inspectAudio,
  outputIssues,
  transcodeAudio,
  unexpectedStageFiles,
  validateExpectedFiles,
  verifySourceManifest,
} from "./bsb-transcode-lib.mjs";

const usage = `Usage:
  node --experimental-strip-types scripts/transcode-bsb-audio.mjs --list
  node --experimental-strip-types scripts/transcode-bsb-audio.mjs \\
    --source <original-bsb-directory> --source-manifest <acquisition-manifest> \\
    --stage <staging-directory> [options]

Options:
  --source-manifest <file>  Required complete acquisition manifest
  --manifest <file>         Default: <stage>.manifest.json
  --checkpoint <file>       Default: <manifest>.checkpoint.json
  --dry-run                 Inspect and report without writing
  --verify-only             Validate an already complete stage; never transcode
  --concurrency <1-8>       Default: 2
  --ffmpeg <executable>     Default: ffmpeg
  --ffprobe <executable>    Default: ffprobe
  --list                    Print all 1,189 expected keys as JSON
`;

export function parseArguments(arguments_) {
  const options = { concurrency: 2, ffmpeg: "ffmpeg", ffprobe: "ffprobe", dryRun: false, verifyOnly: false, list: false };
  for (let index = 0; index < arguments_.length; index += 1) {
    const argument = arguments_[index];
    if (["--source", "--source-manifest", "--stage", "--manifest", "--checkpoint", "--concurrency", "--ffmpeg", "--ffprobe"].includes(argument)) {
      const value = arguments_[index + 1];
      if (!value || value.startsWith("--")) throw new Error(`Missing value for ${argument}`);
      const key = argument.slice(2).replace(/-([a-z])/g, (_match, letter) => letter.toUpperCase());
      options[key] = value;
      index += 1;
    } else if (argument === "--dry-run") options.dryRun = true;
    else if (argument === "--verify-only") options.verifyOnly = true;
    else if (argument === "--list") options.list = true;
    else if (argument === "--help" || argument === "-h") options.help = true;
    else throw new Error(`Unknown argument: ${argument}`);
  }
  options.concurrency = Number(options.concurrency);
  if (!Number.isInteger(options.concurrency) || options.concurrency < 1 || options.concurrency > 8) {
    throw new Error("--concurrency must be an integer from 1 to 8");
  }
  if (options.dryRun && options.verifyOnly) throw new Error("Choose either --dry-run or --verify-only");
  return options;
}

const fileExists = async (file) => {
  try { await access(file); return true; } catch { return false; }
};

const manifestAudio = (audio) => ({
  bytes: audio.bytes,
  sha256: audio.sha256,
  durationSeconds: audio.durationSeconds,
  format: audio.format,
  codec: audio.codec,
  sampleRate: audio.sampleRate,
  channels: audio.channels,
  channelLayout: audio.channelLayout,
  bitrate: audio.bitrate,
  formatBitrate: audio.formatBitrate,
  bitrateMode: audio.packetSizes.length === 1 ? "cbr" : "unknown",
  packetSizes: audio.packetSizes,
  encoderTag: audio.encoderTag,
  id3Version: audio.id3Version,
  xingHeader: audio.xingHeader,
  containerOverheadBytes: audio.containerOverheadBytes,
});

const HASH_PATTERN = /^[0-9a-f]{64}$/;

async function loadCheckpoint(file, expected) {
  let raw;
  try { raw = await readFile(file, "utf8"); } catch (error) {
    if (error.code === "ENOENT") return new Map();
    throw error;
  }
  let checkpoint;
  try { checkpoint = JSON.parse(raw); } catch {
    throw new Error(`Checkpoint is not valid JSON: ${file}`);
  }
  if (checkpoint.schemaVersion !== 1 || checkpoint.expectedPrefix !== "bsb/" ||
      checkpoint.expectedObjects !== expected.length || !Array.isArray(checkpoint.entries)) {
    throw new Error(`Checkpoint metadata does not match this corpus: ${file}`);
  }
  const expectedKeys = new Set(expected.map(({ key }) => key));
  const bindings = new Map();
  for (const entry of checkpoint.entries) {
    if (!entry || !expectedKeys.has(entry.key) || bindings.has(entry.key) ||
        !HASH_PATTERN.test(entry.sourceSha256) || !HASH_PATTERN.test(entry.outputSha256)) {
      throw new Error(`Checkpoint contains an invalid provenance binding: ${file}`);
    }
    bindings.set(entry.key, { sourceSha256: entry.sourceSha256, outputSha256: entry.outputSha256 });
  }
  if (checkpoint.complete !== (bindings.size === expected.length)) {
    throw new Error(`Checkpoint completeness does not match its bindings: ${file}`);
  }
  return bindings;
}

const checkpointDocument = (bindings, expectedLength) => ({
  schemaVersion: 1,
  expectedPrefix: "bsb/",
  expectedObjects: expectedLength,
  complete: bindings.size === expectedLength,
  entries: [...bindings].map(([key, hashes]) => ({ key, ...hashes }))
    .sort((left, right) => compareKeys(left.key, right.key)),
});

export async function runWorkflow(options, expected = expectedBsbFiles()) {
  validateExpectedFiles(expected, { allowFixtureCorpus: options.allowFixtureCorpus });
  if (!Number.isInteger(options.concurrency) || options.concurrency < 1 || options.concurrency > 8) {
    throw new Error("concurrency must be an integer from 1 to 8");
  }
  if (!options.source || !options.sourceManifest || !options.stage) {
    throw new Error("--source, --source-manifest, and --stage are required");
  }
  const manifestArgument = options.manifest ?? `${resolve(options.stage)}.manifest.json`;
  const checkpointArgument = options.checkpoint ?? `${resolve(manifestArgument)}.checkpoint.json`;
  const paths = await assertSafePaths(
    options.source,
    options.stage,
    manifestArgument,
    checkpointArgument,
    options.sourceManifest,
  );
  // Verify every source hash before creating, removing, or transcoding any
  // output. This acquisition manifest is the trust root for the whole run.
  const sourceBindings = await verifySourceManifest(
    paths.source,
    paths.sourceManifest,
    expected,
    { concurrency: options.concurrency },
  );
  const initialExtras = await unexpectedStageFiles(paths.stage, expected);
  if (initialExtras.length) throw new Error(`Unexpected staged files: ${initialExtras.slice(0, 10).join(", ")}`);
  if (!options.dryRun) await mkdir(paths.stage, { recursive: true });
  const bindings = await loadCheckpoint(paths.checkpoint, expected);
  let checkpointWrites = Promise.resolve();
  const bindOutput = async (key, sourceSha256, outputSha256) => {
    bindings.set(key, { sourceSha256, outputSha256 });
    checkpointWrites = checkpointWrites.then(() =>
      atomicWriteJson(paths.checkpoint, checkpointDocument(bindings, expected.length)));
    await checkpointWrites;
  };

  let cursor = 0;
  let completed = 0;
  let workerFailure = null;
  const entries = [];
  const worker = async () => {
    try {
      while (!workerFailure && cursor < expected.length) {
        const item = expected[cursor++];
        const sourceFile = corpusFilePath(paths.source, item);
        const outputFile = corpusFilePath(paths.stage, item);
        const trustedSource = sourceBindings.get(item.key);
        const source = await inspectAudio(sourceFile, {
          ffmpeg: options.ffmpeg,
          ffprobe: options.ffprobe,
          decode: !options.dryRun,
          packets: false,
        });
        assertSourceBinding(item.key, source, trustedSource);
        if (!options.dryRun) await rm(`${outputFile}.transcoding`, { force: true });
        let output = null;
        let issues = ["missing"];
        if (await fileExists(outputFile)) {
          try {
            output = await inspectAudio(outputFile, {
              ffmpeg: options.ffmpeg,
              ffprobe: options.ffprobe,
              decode: !options.dryRun,
            });
            issues = outputIssues(source, output);
          } catch (error) {
            issues = [error.message];
          }
        }

        const binding = bindings.get(item.key);
        if (binding && (binding.sourceSha256 !== trustedSource.sha256 ||
            (output && binding.outputSha256 !== output.sha256))) {
          throw new Error(`${item.key}: provenance mismatch with checkpoint`);
        }
        if (binding && !output) throw new Error(`${item.key}: checkpoint binds a missing staged output`);
        if (!binding && output && issues.length === 0) issues = ["missing provenance binding"];

        let status = "reused";
        if (issues.length) {
          if (options.verifyOnly) throw new Error(`${item.key}: ${issues.join("; ")}`);
          if (options.dryRun) status = "would-transcode";
          else {
            const transcoded = await transcodeAudio(sourceFile, outputFile, {
              ...options,
              expectedSource: trustedSource,
              sourceKey: item.key,
            });
            output = transcoded.output;
            issues = [];
            status = "transcoded";
            await bindOutput(item.key, trustedSource.sha256, output.sha256);
          }
        }
        entries.push({
          key: item.key,
          status,
          valid: issues.length === 0,
          issues,
          source: manifestAudio(source),
          output: output ? manifestAudio(output) : null,
          durationDeltaSeconds: output ? durationDelta(source, output) : null,
        });
        completed += 1;
        if (completed % 25 === 0 || completed === expected.length) {
          console.log(`${options.dryRun ? "Planned" : "Validated"} ${completed}/${expected.length} chapters`);
        }
      }
    } catch (error) {
      workerFailure ??= error;
      throw error;
    }
  };
  await Promise.allSettled(Array.from({ length: options.concurrency }, worker));
  if (workerFailure) throw workerFailure;
  entries.sort((left, right) => compareKeys(left.key, right.key));

  const finalExtras = await unexpectedStageFiles(paths.stage, expected, { allowScratch: options.dryRun });
  const valid = entries.length === expected.length && entries.every((entry) => entry.valid) && finalExtras.length === 0;
  const manifest = {
    schemaVersion: 1,
    generatedAt: new Date().toISOString(),
    complete: !options.dryRun,
    valid,
    expectedPrefix: "bsb/",
    expectedObjects: expected.length,
    durationToleranceSeconds: DURATION_TOLERANCE_SECONDS,
    checkpoint: paths.checkpoint,
    sourceManifest: paths.sourceManifest,
    canonical: CANONICAL_AUDIO,
    summary: {
      valid: entries.filter((entry) => entry.valid).length,
      reused: entries.filter((entry) => entry.status === "reused").length,
      transcoded: entries.filter((entry) => entry.status === "transcoded").length,
      wouldTranscode: entries.filter((entry) => entry.status === "would-transcode").length,
      sourceBytes: entries.reduce((total, entry) => total + entry.source.bytes, 0),
      outputBytes: entries.reduce((total, entry) => total + (entry.output?.bytes ?? 0), 0),
    },
    unexpectedFiles: finalExtras,
    entries,
  };
  if (!options.dryRun) {
    if (!valid) throw new Error("Stage validation failed; manifest was not published");
    await atomicWriteJson(paths.manifest, manifest);
    console.log(`Wrote verified manifest to ${paths.manifest}`);
  }
  return manifest;
}

async function main() {
  let options;
  try { options = parseArguments(process.argv.slice(2)); } catch (error) {
    console.error(error.message);
    console.error(usage);
    process.exitCode = 1;
    return;
  }
  if (options.help) { console.log(usage); return; }
  if (options.list) {
    console.log(JSON.stringify({ expectedObjects: EXPECTED_CHAPTERS, objects: expectedBsbFiles() }, null, 2));
    return;
  }
  try {
    const result = await runWorkflow(options);
    if (options.dryRun) console.log(JSON.stringify({ valid: result.valid, summary: result.summary }, null, 2));
  } catch (error) {
    console.error(error.stack ?? error.message);
    process.exitCode = 1;
  }
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url))) await main();
