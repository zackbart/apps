import { describe, expect, it, vi } from "vitest";
import { audioRequestFromPath, serveAudio } from "../src/audio-storage";

const objectBody = (range?: R2Range): R2ObjectBody => ({
  key: "bsb/JHN/003.mp3",
  version: "test",
  size: 10,
  etag: "etag",
  httpEtag: '"etag"',
  uploaded: new Date(0),
  httpMetadata: { contentType: "audio/mpeg" },
  customMetadata: {},
  range,
  checksums: {} as R2Checksums,
  storageClass: "Standard",
  body: new Blob([range && "suffix" in range ? "6789" : range ? "2345" : "0123456789"]).stream(),
  bodyUsed: false,
  writeHttpMetadata(headers) { headers.set("content-type", "audio/mpeg"); },
  arrayBuffer: async () => new ArrayBuffer(0),
  text: async () => "",
  json: async <T>() => ({} as T),
  blob: async () => new Blob(),
});

describe("R2 audio routes", () => {
  it("accepts only canonical chapter object paths", () => {
    expect(audioRequestFromPath("/api/audio/bsb/JHN/003.mp3")?.key).toBe("bsb/JHN/003.mp3");
    expect(audioRequestFromPath("/api/audio/bsb/JHN/3.mp3")).toBeNull();
    expect(audioRequestFromPath("/api/audio/esv/JHN/003.mp3")?.key).toBe("esv/JHN/003.mp3");
    expect(audioRequestFromPath("/api/audio/csb/JHN/003.mp3")?.key).toBe("csb/JHN/003.mp3");
    expect(audioRequestFromPath("/api/audio/nasb/JHN/003.mp3")?.key).toBe("nasb/JHN/003.mp3");
    expect(audioRequestFromPath("/api/audio/niv/JHN/003.mp3")?.key).toBe("niv/JHN/003.mp3");
    expect(audioRequestFromPath("/api/audio/bsb/NOPE/003.mp3")).toBeNull();
  });

  it("serves complete objects from the private bucket", async () => {
    const bucket = { get: vi.fn().mockResolvedValue(objectBody()) } as unknown as R2Bucket;
    const response = await serveAudio(
      new Request("https://readthebible.nyc/api/audio/bsb/JHN/003.mp3"),
      bucket,
    );
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("audio/mpeg");
    expect(response.headers.get("accept-ranges")).toBe("bytes");
    expect(response.headers.get("content-length")).toBe("10");
    expect(await response.text()).toBe("0123456789");
  });

  it("returns correct partial-content metadata for seeking", async () => {
    const bucket = { get: vi.fn().mockResolvedValue(objectBody({ offset: 2, length: 4 })) } as unknown as R2Bucket;
    const response = await serveAudio(
      new Request("https://readthebible.nyc/api/audio/bsb/JHN/003.mp3", { headers: { range: "bytes=2-5" } }),
      bucket,
    );
    expect(response.status).toBe(206);
    expect(response.headers.get("content-range")).toBe("bytes 2-5/10");
    expect(response.headers.get("content-length")).toBe("4");
    expect(await response.text()).toBe("2345");
  });

  it("resolves suffix ranges against the complete object size", async () => {
    const bucket = { get: vi.fn().mockResolvedValue(objectBody({ suffix: 4 })) } as unknown as R2Bucket;
    const response = await serveAudio(
      new Request("https://readthebible.nyc/api/audio/bsb/JHN/003.mp3", { headers: { range: "bytes=-4" } }),
      bucket,
    );
    expect(response.status).toBe(206);
    expect(response.headers.get("content-range")).toBe("bytes 6-9/10");
    expect(response.headers.get("content-length")).toBe("4");
    expect(await response.text()).toBe("6789");
  });

  it("reports the object size for an unsatisfiable range", async () => {
    const bucket = {
      get: vi.fn().mockRejectedValue(new Error("Invalid range")),
      head: vi.fn().mockResolvedValue({ size: 10 }),
    } as unknown as R2Bucket;
    const response = await serveAudio(
      new Request("https://readthebible.nyc/api/audio/bsb/JHN/003.mp3", { headers: { range: "bytes=99-100" } }),
      bucket,
    );
    expect(response.status).toBe(416);
    expect(response.headers.get("content-range")).toBe("bytes */10");
  });

  it("fails closed when an object is absent from R2", async () => {
    const bucket = { get: vi.fn().mockResolvedValue(null) } as unknown as R2Bucket;
    const response = await serveAudio(
      new Request("https://readthebible.nyc/api/audio/bsb/JHN/003.mp3"),
      bucket,
    );
    expect(response.status).toBe(404);
    expect(bucket.get).toHaveBeenCalledOnce();
  });
});
