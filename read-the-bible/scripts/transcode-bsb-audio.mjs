#!/usr/bin/env node
import { access, mkdir, rm } from "node:fs/promises";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  CANONICAL_AUDIO,
  DURATION_TOLERANCE_SECONDS,
  EXPECTED_CHAPTERS,
  assertSafePaths,
  atomicWriteJson,
  durationDelta,
  expectedBsbFiles,
  inspectAudio,
  outputIssues,
  transcodeAudio,
  unexpectedStageFiles,
} from "./bsb-transcode-lib.mjs";

const usage = `Usage:
  node --experimental-strip-types scripts/transcode-bsb-audio.mjs --list
  node --experimental-strip-types scripts/transcode-bsb-audio.mjs \\
    --source <original-bsb-directory> --stage <staging-directory> [options]

Options:
  --manifest <file>       Default: <stage>.manifest.json
  --dry-run               Inspect and report without writing
  --verify-only           Validate an already complete stage; never transcode
  --concurrency <1-8>     Default: 2
  --ffmpeg <executable>   Default: ffmpeg
  --ffprobe <executable>  Default: ffprobe
  --list                  Print all 1,189 expected keys as JSON
`;

export function parseArguments(arguments_) {
  const options = { concurrency: 2, ffmpeg: "ffmpeg", ffprobe: "ffprobe", dryRun: false, verifyOnly: false, list: false };
  for (let index = 0; index < arguments_.length; index += 1) {
    const argument = arguments_[index];
    if (["--source", "--stage", "--manifest", "--concurrency", "--ffmpeg", "--ffprobe"].includes(argument)) {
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
  bitrateMode: audio.packetSizes.length === 1 ? "cbr" : "unknown",
  packetSizes: audio.packetSizes,
  encoderTag: audio.encoderTag,
});

export async function runWorkflow(options, expected = expectedBsbFiles()) {
  if (expected.length !== EXPECTED_CHAPTERS && !options.allowFixtureCorpus) {
    throw new Error(`Production workflow requires exactly ${EXPECTED_CHAPTERS} expected chapters`);
  }
  if (!options.source || !options.stage) throw new Error("--source and --stage are required");
  const manifestArgument = options.manifest ?? `${resolve(options.stage)}.manifest.json`;
  const paths = await assertSafePaths(options.source, options.stage, manifestArgument);
  const initialExtras = await unexpectedStageFiles(paths.stage, expected);
  if (initialExtras.length) throw new Error(`Unexpected staged files: ${initialExtras.slice(0, 10).join(", ")}`);
  if (!options.dryRun) await mkdir(paths.stage, { recursive: true });

  let cursor = 0;
  let completed = 0;
  const entries = [];
  const worker = async () => {
    while (cursor < expected.length) {
      const item = expected[cursor++];
      const sourceFile = resolve(paths.source, item.relativePath);
      const outputFile = resolve(paths.stage, item.relativePath);
      if (!options.dryRun) await rm(`${outputFile}.transcoding`, { force: true });
      const source = await inspectAudio(sourceFile, {
        ffmpeg: options.ffmpeg,
        ffprobe: options.ffprobe,
        decode: !options.dryRun,
        hash: !options.dryRun,
        packets: false,
      });
      let output = null;
      let issues = ["missing"];
      if (await fileExists(outputFile)) {
        try {
          output = await inspectAudio(outputFile, {
            ffmpeg: options.ffmpeg,
            ffprobe: options.ffprobe,
            decode: !options.dryRun,
            hash: !options.dryRun,
          });
          issues = outputIssues(source, output);
        } catch (error) {
          issues = [error.message];
        }
      }

      let status = "reused";
      if (issues.length) {
        if (options.verifyOnly) throw new Error(`${item.key}: ${issues.join("; ")}`);
        if (options.dryRun) status = "would-transcode";
        else {
          const transcoded = await transcodeAudio(sourceFile, outputFile, options);
          output = transcoded.output;
          issues = [];
          status = "transcoded";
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
  };
  await Promise.all(Array.from({ length: options.concurrency }, worker));
  entries.sort((left, right) => left.key.localeCompare(right.key));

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
