import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, rename, rm, stat, symlink, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, resolve } from "node:path";
import test from "node:test";
import {
  CANONICAL_AUDIO,
  EXPECTED_CHAPTERS,
  STALE_ATOMIC_TEMP_MS,
  assertSafePaths,
  atomicWriteJson,
  canonicalIssues,
  compareKeys,
  expectedBsbFiles,
  inspectAudio,
  run,
  unexpectedStageFiles,
} from "./bsb-transcode-lib.mjs";
import { parseArguments, runWorkflow } from "./transcode-bsb-audio.mjs";

test("the production plan contains exactly the canonical 1,189 BSB keys", () => {
  const files = expectedBsbFiles();
  assert.equal(files.length, EXPECTED_CHAPTERS);
  assert.equal(new Set(files.map(({ key }) => key)).size, EXPECTED_CHAPTERS);
  assert.ok(files.some(({ key }) => key === "bsb/GEN/001.mp3"));
  assert.ok(files.some(({ key }) => key === "bsb/PSA/119.mp3"));
  assert.ok(files.some(({ key }) => key === "bsb/REV/022.mp3"));
  assert.ok(files.every(({ key }) => /^bsb\/[0-9A-Z]{3}\/\d{3}\.mp3$/.test(key)));
  assert.deepEqual(["z", "ä", "a", "Z"].sort(compareKeys), ["Z", "a", "z", "ä"]);
});

test("argument parsing rejects ambiguous or excessive execution", () => {
  assert.throws(() => parseArguments(["--dry-run", "--verify-only"]));
  assert.throws(() => parseArguments(["--concurrency", "9"]));
  assert.throws(() => parseArguments(["--source", "value", "--unknown"]));
});

test("path safeguards reject overlap and control files in either audio tree", async () => {
  const root = await mkdtemp(resolve(tmpdir(), "bsb-transcode-safety-"));
  try {
    const source = resolve(root, "source");
    await mkdir(source);
    await assert.rejects(() => assertSafePaths(source, source, resolve(root, "manifest.json")));
    await assert.rejects(() => assertSafePaths(source, resolve(source, "stage"), resolve(root, "manifest.json")));
    await assert.rejects(() => assertSafePaths(source, resolve(root, "stage"), resolve(root, "stage/manifest.json")));
    await assert.rejects(() => assertSafePaths(source, resolve(root, "stage"), resolve(source, "manifest.json")));
    await assert.rejects(() => assertSafePaths(
      source, resolve(root, "stage"), resolve(root, "manifest.json"), resolve(source, "checkpoint.json"),
    ));
    await assert.rejects(() => assertSafePaths(
      source, resolve(root, "stage"), resolve(root, "manifest.json"), resolve(root, "stage/checkpoint.json"),
    ));
    await assert.rejects(() => assertSafePaths(
      source, resolve(root, "stage"), resolve(root, "control.json"), resolve(root, "control.json"),
    ));
    await symlink(root, resolve(root, "linked-parent"));
    await assert.rejects(() => assertSafePaths(source, resolve(root, "linked-parent/stage"), resolve(root, "manifest.json")));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("atomic JSON writes clear stale crash temps without colliding with live temp names", async () => {
  const root = await mkdtemp(resolve(tmpdir(), "bsb-transcode-atomic-"));
  try {
    const target = resolve(root, "checkpoint.json");
    const stale = resolve(root, ".checkpoint.json.123.tmp");
    await writeFile(stale, "partial");
    const old = new Date(Date.now() - STALE_ATOMIC_TEMP_MS - 1_000);
    await utimes(stale, old, old);
    await atomicWriteJson(target, { safe: true });
    assert.deepEqual(JSON.parse(await readFile(target, "utf8")), { safe: true });
    await assert.rejects(() => stat(stale), { code: "ENOENT" });
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

const fixtureChapters = [
  { key: "bsb/GEN/001.mp3", bookCode: "GEN", chapter: 1, relativePath: "GEN/001.mp3" },
  { key: "bsb/REV/022.mp3", bookCode: "REV", chapter: 22, relativePath: "REV/022.mp3" },
];

const generateSource = async (file, frequency = 440) => {
  await mkdir(dirname(file), { recursive: true });
  await run("ffmpeg", [
    "-nostdin", "-hide_banner", "-loglevel", "error", "-y", "-f", "lavfi", "-i",
    `sine=frequency=${frequency}:duration=0.6`, "-ac", "1", "-ar", "44100",
    "-codec:a", "libmp3lame", "-b:a", "192k", file,
  ]);
};

test("tiny corpus transcodes, validates, resumes, dry-runs, and rejects extras", async () => {
  const root = await mkdtemp(resolve(tmpdir(), "bsb-transcode-integration-"));
  const source = resolve(root, "source");
  const stage = resolve(root, "stage");
  const dryStage = resolve(root, "dry-stage");
  const manifest = resolve(root, "manifest.json");
  const fixtures = fixtureChapters;
  try {
    for (const [index, fixture] of fixtures.entries()) {
      const file = resolve(source, fixture.relativePath);
      await generateSource(file, 440 + index * 110);
    }

    const options = { source, stage, manifest, concurrency: 2, ffmpeg: "ffmpeg", ffprobe: "ffprobe", allowFixtureCorpus: true };
    const first = await runWorkflow(options, fixtures);
    assert.equal(first.valid, true);
    assert.equal(first.summary.transcoded, 2);
    assert.equal(first.summary.reused, 0);
    assert.deepEqual(first.unexpectedFiles, []);
    assert.deepEqual(first.entries.map(({ key }) => key), fixtures.map(({ key }) => key));
    const persisted = JSON.parse(await readFile(manifest, "utf8"));
    assert.equal(persisted.valid, true);
    assert.equal(persisted.entries[0].output.id3Version, 4);
    assert.ok(["Xing", "Info"].includes(persisted.entries[0].output.xingHeader));
    assert.ok(Number.isFinite(persisted.entries[0].output.formatBitrate));

    for (const fixture of fixtures) {
      const inspected = await inspectAudio(resolve(stage, fixture.relativePath));
      assert.deepEqual(canonicalIssues(inspected), []);
      assert.equal(inspected.bitrate, CANONICAL_AUDIO.bitrate);
      assert.equal(inspected.sampleRate, CANONICAL_AUDIO.sampleRate);
    }
    const before = await Promise.all(fixtures.map(({ relativePath }) => stat(resolve(stage, relativePath))));
    const second = await runWorkflow(options, fixtures);
    const after = await Promise.all(fixtures.map(({ relativePath }) => stat(resolve(stage, relativePath))));
    assert.equal(second.summary.reused, 2);
    assert.equal(second.summary.transcoded, 0);
    assert.deepEqual(after.map(({ mtimeMs }) => mtimeMs), before.map(({ mtimeMs }) => mtimeMs));

    const dry = await runWorkflow({ ...options, stage: dryStage, manifest: resolve(root, "dry.json"), dryRun: true }, fixtures);
    assert.equal(dry.valid, false);
    assert.equal(dry.summary.wouldTranscode, 2);
    await assert.rejects(() => stat(dryStage));

    await writeFile(resolve(stage, "unexpected.txt"), "nope");
    assert.deepEqual(await unexpectedStageFiles(stage, fixtures), ["unexpected.txt"]);
    await assert.rejects(() => runWorkflow(options, fixtures), /Unexpected staged files/);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("checkpoint provenance rejects swapped equal-duration chapters in resume and verify-only", async () => {
  const root = await mkdtemp(resolve(tmpdir(), "bsb-transcode-provenance-"));
  const source = resolve(root, "source");
  const stage = resolve(root, "stage");
  const manifest = resolve(root, "manifest.json");
  const checkpoint = resolve(root, "checkpoint.json");
  try {
    for (const [index, fixture] of fixtureChapters.entries()) {
      await generateSource(resolve(source, fixture.relativePath), 330 + index * 330);
    }
    const options = {
      source, stage, manifest, checkpoint, concurrency: 2, ffmpeg: "ffmpeg", ffprobe: "ffprobe", allowFixtureCorpus: true,
    };
    await runWorkflow(options, fixtureChapters);
    const first = resolve(stage, fixtureChapters[0].relativePath);
    const second = resolve(stage, fixtureChapters[1].relativePath);
    const swap = resolve(root, "swap.mp3");
    await rename(first, swap);
    await rename(second, first);
    await rename(swap, second);
    await assert.rejects(
      () => runWorkflow({ ...options, verifyOnly: true }, fixtureChapters),
      /provenance mismatch with checkpoint/,
    );
    await assert.rejects(
      () => runWorkflow(options, fixtureChapters),
      /provenance mismatch with checkpoint/,
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("a durable partial checkpoint safely resumes after interruption", async () => {
  const root = await mkdtemp(resolve(tmpdir(), "bsb-transcode-resume-"));
  const source = resolve(root, "source");
  const stage = resolve(root, "stage");
  const manifest = resolve(root, "manifest.json");
  const checkpoint = resolve(root, "checkpoint.json");
  const options = {
    source, stage, manifest, checkpoint, concurrency: 1, ffmpeg: "ffmpeg", ffprobe: "ffprobe", allowFixtureCorpus: true,
  };
  try {
    await generateSource(resolve(source, fixtureChapters[0].relativePath));
    const broken = resolve(source, fixtureChapters[1].relativePath);
    await mkdir(dirname(broken), { recursive: true });
    await writeFile(broken, "interrupted download");
    await assert.rejects(() => runWorkflow(options, fixtureChapters), /ffprobe exited/);
    const partial = JSON.parse(await readFile(checkpoint, "utf8"));
    assert.equal(partial.complete, false);
    assert.deepEqual(partial.entries.map(({ key }) => key), [fixtureChapters[0].key]);
    const completedBefore = await stat(resolve(stage, fixtureChapters[0].relativePath));

    await generateSource(broken, 880);
    const resumed = await runWorkflow(options, fixtureChapters);
    const completedAfter = await stat(resolve(stage, fixtureChapters[0].relativePath));
    assert.equal(resumed.summary.reused, 1);
    assert.equal(resumed.summary.transcoded, 1);
    assert.equal(completedAfter.mtimeMs, completedBefore.mtimeMs);
    const complete = JSON.parse(await readFile(checkpoint, "utf8"));
    assert.equal(complete.complete, true);
    assert.equal(complete.entries.length, 2);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("canonical validation rejects missing seek headers, ID3v2.3, and excessive metadata overhead", async () => {
  const root = await mkdtemp(resolve(tmpdir(), "bsb-transcode-negative-"));
  const makeCandidate = async (name, extraArguments) => {
    const file = resolve(root, name);
    await run("ffmpeg", [
      "-nostdin", "-hide_banner", "-loglevel", "error", "-y", "-f", "lavfi", "-i",
      "sine=frequency=440:duration=0.6", "-map_metadata", "-1", "-vn", "-map", "0:a:0",
      "-codec:a", "libmp3lame", "-b:a", "32k", "-ar", "48000", "-ac", "1",
      ...extraArguments, "-f", "mp3", file,
    ]);
    return inspectAudio(file);
  };
  try {
    const noSeekHeader = await makeCandidate("no-seek.mp3", ["-write_xing", "0", "-id3v2_version", "4"]);
    assert.ok(canonicalIssues(noSeekHeader).some((issue) => issue === "xingHeader=none"));

    const oldId3 = await makeCandidate("id3v23.mp3", ["-write_xing", "1", "-id3v2_version", "3"]);
    assert.ok(["Xing", "Info"].includes(oldId3.xingHeader));
    assert.ok(canonicalIssues(oldId3).some((issue) => issue === "id3Version=3"));

    const bloated = await makeCandidate("bloated.mp3", [
      "-write_xing", "1", "-id3v2_version", "4", "-metadata", `comment=${"x".repeat(12_000)}`,
    ]);
    assert.ok(["Xing", "Info"].includes(bloated.xingHeader));
    assert.ok(canonicalIssues(bloated).some((issue) => issue.startsWith("containerOverheadBytes=")));
    assert.ok(canonicalIssues(bloated).some((issue) => issue.startsWith("formatBitrate=")));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
