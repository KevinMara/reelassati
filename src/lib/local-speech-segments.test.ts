import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Asset, EditProject } from "@contracts/workspace";
import { parseLocalTranscriptSegments } from "@contracts/local-transcript";
import { LOCAL_SILENCE_CHECK } from "@contracts/local-speech-model";
import {
  getTranscriptCutWords,
  buildTranscriptCutPlan,
} from "./transcript-cuts";
import { measureCatalogSourceSilence, transcribeMediaLocally } from "./local-transcription";
import i18n from "./i18n";
import { loadUiLocale } from "./i18n/load-ui-locale";

const localApi = vi.hoisted(() => ({
  captureUploadRequestScope: vi.fn(),
  downloadAssetBlob: vi.fn(),
  registerLocalTranscript: vi.fn(),
}));
vi.mock("./platform-api", () => ({
  captureUploadRequestScope: localApi.captureUploadRequestScope,
  platformApi: localApi,
}));
import {
  localSpeechSegments,
  type LocalSpeechOutput,
} from "./local-speech-segments";

describe("measured local speech timing", () => {
  it("keeps a stranded negative at its measured entrance, still grouping an ordinary one-word tail", () => {
    for (const tail of ["didn't.", "won’t!", "not.", "never.", "NO!", "cannot.", "did.", "notice."]) {
      const phrase = "I thought it would work but it " + tail;
      const chunks = phrase.split(" ").map((word, i) => ({
        text: " " + word, timestamp: [i * .25, (i + 1) * .25] as [number, number],
      }));
      const output = { chunks, text: " " + phrase, phraseStarts: [0] };
      const segments = localSpeechSegments(output, 2);
      expect(segments.map(s => s.text).join(" ")).toBe(phrase);
      const negative = tail !== "did." && tail !== "notice.";
      expect(segments[1].start).toBe(negative ? 1.75 : 1);
      expect(segments[1].words?.at(-1)).toEqual({ text: tail, start: 1.75, end: 2 });
    }
  });

  it("preserves quoted and comma-ended negations without changing natural breaks", () => {
    for (const [prefix, tail, protect] of [
      ["He turned around and quietly told us", "“don’t,”", true],
      ["We thought it might rain but it", "didn't.”", true],
      ["Se mi chiedi se l’ho fatto direi", "«mai».", true],
      ["Dopo la chiamata non si è presentato", "nessuno,", true],
      ["Alla fine di tutto non mi resta", "niente!", true],
      ["He turned around and quietly told us", "“notice,”", false],
      ["Fra tutte le persone ho visto il", "nonno.", false],
    ] as const) {
      const phrase = prefix + " " + tail + (/^(He|We) /.test(prefix) ? " Then" : " Poi");
      const chunks = phrase.split(" ").map((word, i) => ({
        text: " " + word, timestamp: [i * .25, (i + 1) * .25] as [number, number],
      }));
      const output = { chunks, text: " " + phrase, phraseStarts: [2] };
      const segments = localSpeechSegments(output, 2.25);
      expect(segments[1].start, phrase).toBe(protect ? 1.75 : 1);
      expect(segments[2].start).toBe(2);
      expect(segments.map(s => s.text).join(" ")).toBe(phrase);
      // A word already inside a natural phrase never splits that phrase.
      const short = chunks.slice(1, 8);
      const natural = localSpeechSegments({
        chunks: short, text: short.map(w => w.text).join(""), phraseStarts: [.25],
      }, 2.25);
      expect(natural).toHaveLength(1);
      expect(natural[0].words?.at(-1)?.text).toBe(tail);
    }
  });

  it("groups words without changing boundaries and ends a phrase at punctuation", () => {
    const segments = localSpeechSegments(
      {
        text: "Ciao mondo. Nuova frase",
        chunks: [
          { text: " Ciao", timestamp: [0.12, 0.4] },
          { text: " mondo.", timestamp: [0.41, 0.8] },
          { text: " Nuova", timestamp: [1, 1.2] },
          { text: " frase", timestamp: [1.22, 1.7] },
        ],
      },
      2
    );
    expect(segments.map(s => [s.text, s.start, s.end])).toEqual([
      ["Ciao mondo.", 0.12, 0.8],
      ["Nuova frase", 1, 1.7],
    ]);
    expect(segments[0].words?.[0]).toEqual({
      text: "Ciao",
      start: 0.12,
      end: 0.4,
    });
  });
  it("clamps a measured endpoint to the source but rejects words entirely outside it", () => {
    expect(
      localSpeechSegments(
        { text: "fine", chunks: [{ text: "fine", timestamp: [1.8, 2.1] }] },
        2
      )[0].end
    ).toBe(2);
    expect(() =>
      localSpeechSegments(
        { text: "oltre", chunks: [{ text: "oltre", timestamp: [2.1, 2.4] }] },
        2
      )
    ).toThrow("usable word timings");
  });
  it.each([null, NaN, Infinity])(
    "rejects missing or nonfinite endpoints (%s)",
    end => {
      expect(() =>
        localSpeechSegments(
          {
            text: "test",
            chunks: [{ text: "test", timestamp: [0, end] }],
          } as LocalSpeechOutput,
          2
        )
      ).toThrow();
    }
  );
  it("rejects nonempty untimed output and reversed ordering", () => {
    expect(() => localSpeechSegments({ text: "untimed" }, 2)).toThrow();
    expect(() =>
      localSpeechSegments(
        {
          text: "a b",
          chunks: [
            { text: "a", timestamp: [1, 1.2] },
            { text: "b", timestamp: [0.5, 0.7] },
          ],
        },
        2
      )
    ).toThrow("unordered");
    expect(localSpeechSegments({ text: "", chunks: [] }, 2)).toEqual([]);
  });
  it("rejects partial word alignment instead of silently dropping recognized speech", () => {
    expect(() =>
      localSpeechSegments(
        {
          text: "first missing last",
          chunks: [
            { text: "first", timestamp: [0, 0.3] },
            { text: "last", timestamp: [1, 1.3] },
          ],
        },
        2
      )
    ).toThrow("incomplete word timings");
    expect(() =>
      localSpeechSegments(
        { text: "", chunks: [{ text: "extra", timestamp: [0, 0.3] }] },
        2
      )
    ).toThrow("incomplete word timings");
    expect(
      localSpeechSegments(
        {
          text: " first  last ",
          chunks: [
            { text: "first", timestamp: [0, 0.3] },
            { text: " last", timestamp: [0.4, 0.7] },
          ],
        },
        2
      )[0].text
    ).toBe("first last");
  });
  it("rejects decreasing word ends so every word stays inside its segment", () => {
    expect(() =>
      localSpeechSegments(
        {
          text: "first last",
          chunks: [
            { text: "first", timestamp: [0, 1.8] },
            { text: "last", timestamp: [1, 1.3] },
          ],
        },
        2
      )
    ).toThrow("unordered word timings");
  });
  it.each([null, NaN, Infinity, -1])(
    "rejects invalid word starts (%s)",
    start => {
      expect(() =>
        localSpeechSegments(
          { text: "word", chunks: [{ text: "word", timestamp: [start, 1] }] },
          2
        )
      ).toThrow("usable word timings");
    }
  );
  it("rejects all-zero timing without a measured neighbour and invalid source duration", () => {
    expect(() =>
      localSpeechSegments(
        { text: "word", chunks: [{ text: "word", timestamp: [1, 1] }] },
        2
      )
    ).toThrow("usable word timings");
    expect(() => localSpeechSegments({ text: "", chunks: [] }, 0)).toThrow(
      "source duration"
    );
  });
  it("coalesces ambiguous lexical tokens using measured outer boundaries and preserves all text", () => {
    const output: LocalSpeechOutput = {
      text: "Se tu puoi farlo, fallo ora.",
      chunks: [
        { text: " Se", timestamp: [0.2, 0.2] },
        { text: " tu", timestamp: [0.2, 0.2] },
        { text: " puoi", timestamp: [0.2, 0.6] },
        { text: " farlo,", timestamp: [0.6, 0.6] },
        { text: " fallo", timestamp: [0.6, 1] },
        { text: " ora.", timestamp: [1, 1] },
      ],
    };
    const segments = localSpeechSegments(output, 2);
    expect(segments.flatMap(segment => segment.words ?? [])).toEqual([
      { text: "Se tu puoi", start: 0.2, end: 0.6 },
      { text: "farlo, fallo ora.", start: 0.6, end: 1 },
    ]);
    expect(segments.map(segment => segment.text).join(" ")).toBe(output.text);
    expect(parseLocalTranscriptSegments(segments, 2)).toEqual(segments);
  });
  it("exposes an ambiguous group as one cut selection with no fabricated internal clock", () => {
    const segments = localSpeechSegments(
      {
        text: "Se puoi vai",
        chunks: [
          { text: " Se", timestamp: [0.2, 0.2] },
          { text: " puoi", timestamp: [0.2, 0.6] },
          { text: " vai", timestamp: [0.6, 1] },
        ],
      },
      2
    );
    const source: Asset = {
      id: "source",
      name: "Source",
      kind: "video",
      contentType: "video/mp4",
      url: "/source",
      size: 100,
      duration: 2,
      status: "ready",
      createdAt: "now",
    };
    const project: EditProject = {
      id: "p",
      title: "Speech",
      template: "blank",
      status: "editing",
      platform: "instagram",
      aspectRatio: "1:1",
      duration: 2,
      playhead: 0,
      createdAt: "now",
      updatedAt: "now",
      revisions: [],
      proposedChanges: [],
      qualitySignals: [],
      transcript: segments.map(segment => ({
        ...segment,
        sourceClipId: "clip",
      })),
      clips: [
        {
          id: "clip",
          assetId: "source",
          track: "video",
          label: "Source",
          start: 0,
          duration: 2,
          inPoint: 0,
          outPoint: 2,
          locked: false,
          color: "#fff",
        },
      ],
    };
    const choices = getTranscriptCutWords(project, [source]);
    expect(choices.map(word => [word.text, word.start, word.end])).toEqual([
      ["Se puoi", 0.2, 0.6],
      ["vai", 0.6, 1],
    ]);
    expect(
      buildTranscriptCutPlan(project, [source], [choices[0]]).intervals
    ).toEqual([{ start: 0.2, end: 0.6 }]);
  });
});

describe("foreground local transcription lifetime", () => {
  const asset = { id: "source", kind: "audio", duration: 2 } as Asset;
  const workers: Array<{
    onmessage: ((event: { data: unknown }) => void) | null;
    onerror: (() => void) | null;
    onmessageerror: (() => void) | null;
    terminate: ReturnType<typeof vi.fn>;
    postMessage: ReturnType<typeof vi.fn>;
  }> = [];
  let page: EventTarget;
  let decode: ReturnType<typeof vi.fn>;
  let close: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.clearAllMocks();
    workers.length = 0;
    page = new EventTarget();
    vi.stubGlobal("window", Object.assign(page, { setTimeout, clearTimeout }));
    localApi.captureUploadRequestScope.mockResolvedValue({
      ownerEmail: "owner@example.com",
      brandId: "default",
    });
    localApi.downloadAssetBlob.mockResolvedValue(new Blob(["audio"]));
    localApi.registerLocalTranscript.mockImplementation(async input => ({
      segments: input.segments,
    }));
    decode = vi.fn().mockResolvedValue({
      duration: 2, length: 1, numberOfChannels: 1,
      getChannelData: () => Float32Array.of(0.1),
    });
    close = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal(
      "AudioContext",
      class {
        decodeAudioData = decode;
        close = close;
      }
    );
    vi.stubGlobal(
      "OfflineAudioContext",
      class {
        destination = {};
        createBufferSource = () => ({
          buffer: null,
          connect: vi.fn(),
          start: vi.fn(),
          stop: vi.fn(),
          disconnect: vi.fn(),
        });
        startRendering = async () => ({
          getChannelData: () => new Float32Array(32_000),
        });
      }
    );
    vi.stubGlobal(
      "Worker",
      class {
        onmessage = null;
        onerror = null;
        onmessageerror = null;
        terminate = vi.fn();
        postMessage = vi.fn();
        constructor() {
          workers.push(this);
        }
      }
    );
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });
  const waitForWorker = async () => {
    await vi.waitFor(() => expect(workers).toHaveLength(1));
    return workers[0];
  };

  const picture = {
    ...asset, kind: "video", variantGroupId: "shared-catalog:sample", size: 5,
    status: "ready", contentType: "video/mp4",
    catalog: {
      kind: "video", id: "sample", duration: 2,
      media: {
        bytes: 5, contentType: "video/mp4",
        sha256: "6ed8919ce20490a5e3ad8630a4fab69475297abd07db73918dd5f36fcfaeb11b",
      },
    },
  } as Asset;
  const scope = { ownerId: "owner", ownerEmail: "owner@example.com", brandId: "default" };
  const probe = (signal = new AbortController().signal) =>
    measureCatalogSourceSilence(picture, "project", scope, signal, vi.fn());

  it.each(["zero", "quiet", "opposite", "missing", "partial", "wrong-bytes"] as const)(
    "only registers measured full catalog silence with no recognition (%s)", async kind => {
      const length = kind === "partial" ? 16000 : 32000;
      const left = new Float32Array(length), right = new Float32Array(length);
      if (kind === "quiet") right[length - 1] = 1e-30;
      if (kind === "opposite") { left[0] = 0.1; right[0] = -0.1; }
      if (kind === "wrong-bytes") localApi.downloadAssetBlob.mockResolvedValue(new Blob(["other"]));
      if (kind === "missing") decode.mockRejectedValue(new Error("No sound track"));
      else decode.mockResolvedValue({
        duration: length / 16000, length, sampleRate: 16000, numberOfChannels: 2,
        getChannelData: (channel: number) => [left, right][channel],
      });
      const mix = vi.fn(), fetchModel = vi.fn();
      vi.stubGlobal("OfflineAudioContext", mix);
      vi.stubGlobal("fetch", fetchModel);
      const result = await probe();
      if (kind === "zero") {
        expect(result?.segments).toEqual([]);
        expect(localApi.registerLocalTranscript).toHaveBeenCalledExactlyOnceWith(
          { assetId: picture.id, projectId: "project", segments: [], method: LOCAL_SILENCE_CHECK },
          expect.objectContaining({ scope })
        );
      } else {
        expect(result).toBeUndefined();
        expect(localApi.registerLocalTranscript).not.toHaveBeenCalled();
      }
      expect(close).toHaveBeenCalledTimes(kind === "wrong-bytes" ? 0 : 1);
      expect(mix).not.toHaveBeenCalled();
      expect(fetchModel).not.toHaveBeenCalled();
      expect(workers).toHaveLength(0);
    }
  );

  it("stops a catalog measurement on page exit before registration", async () => {
    decode.mockImplementation(async () => {
      page.dispatchEvent(new Event("pagehide"));
      return { duration: 2 };
    });
    await expect(probe()).rejects.toMatchObject({ name: "AbortError" });
    expect(close).toHaveBeenCalledTimes(1);
    expect(localApi.registerLocalTranscript).not.toHaveBeenCalled();
  });

  it("registers an empty transcript for all-zero original channels without starting Whisper", async () => {
    const zeros = new Float32Array(32_000);
    decode.mockResolvedValue({
      duration: 2, length: zeros.length, numberOfChannels: 2,
      getChannelData: () => zeros,
    });
    const downmix = vi.fn();
    const fetchModel = vi.fn();
    vi.stubGlobal("OfflineAudioContext", downmix);
    vi.stubGlobal("fetch", fetchModel);
    const progress = vi.fn();
    const result = await transcribeMediaLocally(asset, undefined, undefined, progress);
    expect(result.segments).toEqual([]);
    expect(localApi.registerLocalTranscript).toHaveBeenCalledWith(
      { assetId: asset.id, projectId: undefined, segments: [], method: LOCAL_SILENCE_CHECK },
      expect.anything()
    );
    expect(downmix).not.toHaveBeenCalled();
    expect(fetchModel).not.toHaveBeenCalled();
    expect(workers).toHaveLength(0);
    expect(progress.mock.calls.flat().join(" ")).not.toMatch(/Whisper|Downloading/i);
    expect(vi.getTimerCount()).toBe(0);
  });

  it.each([
    ["a quiet sample in the second channel", [0, 1e-30]],
    ["stereo that cancels in the mono downmix", [0.25, -0.25]],
  ] as const)("runs Whisper for %s", async (_label, values) => {
    const channels = values.map(value => Float32Array.of(0, 0, value));
    decode.mockResolvedValue({
      duration: 2, length: 3, numberOfChannels: channels.length,
      getChannelData: (index: number) => channels[index],
    });
    const pending = transcribeMediaLocally(asset);
    const worker = await waitForWorker();
    worker.onmessage!({ data: { type: "result", output: { text: "", chunks: [] } } });
    await pending;
    expect(localApi.registerLocalTranscript).toHaveBeenCalledWith(
      { assetId: asset.id, projectId: undefined, segments: [] }, expect.anything()
    );
  });

  it("closes decoding promptly on Stop and never starts a worker for a late decode", async () => {
    let finishDecode!: (buffer: { duration: number }) => void;
    decode.mockImplementation(
      () =>
        new Promise(resolve => {
          finishDecode = resolve;
        })
    );
    const controller = new AbortController();
    const pending = transcribeMediaLocally(
      asset,
      undefined,
      undefined,
      undefined,
      controller.signal
    );
    const rejected = expect(pending).rejects.toMatchObject({
      name: "AbortError",
    });
    await vi.waitFor(() => expect(decode).toHaveBeenCalled());
    controller.abort();
    await rejected;
    expect(close).toHaveBeenCalledOnce();
    finishDecode({ duration: 2 });
    await Promise.resolve();
    expect(workers).toHaveLength(0);
    expect(localApi.registerLocalTranscript).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("checks original bytes before decode or registration and keeps explicit languages independent", async () => {
    const evidence = {
      assetId: asset.id, originalSha256: "1".repeat(64), duration: 2,
      counts: [{ start: .1, join: .5, end: 1.2, low: 1, high: 6, before: "prima", after: "poi" }],
    };
    const transcribe = (language?: string) =>
      transcribeMediaLocally(asset, language, undefined, undefined, undefined, undefined, false, evidence);
    await expect(transcribe()).rejects.toMatchObject({ speechIssue: "source" });
    expect(decode).not.toHaveBeenCalled();
    expect(close).toHaveBeenCalledOnce();
    expect(localApi.registerLocalTranscript).not.toHaveBeenCalled();
    expect(workers).toHaveLength(0);
    const pending = transcribe("en");
    const worker = await waitForWorker();
    expect(worker.postMessage.mock.calls[0][0]).not.toHaveProperty("counts");
    expect(worker.postMessage.mock.calls[0][0]).not.toHaveProperty("witnesses");
    worker.onmessage!({ data: {
      type: "result", language: "en", output: { text: "True", chunks: [{ text: "True", timestamp: [.1, .6] }] },
    } });
    expect((await pending).segments[0].text).toBe("True");
    expect(localApi.registerLocalTranscript).toHaveBeenCalledOnce();
  });

  it("terminates the worker on pagehide and ignores any late result", async () => {
    const pending = transcribeMediaLocally(asset);
    const rejected = expect(pending).rejects.toMatchObject({
      name: "AbortError",
    });
    const worker = await waitForWorker();
    const lateMessage = worker.onmessage!;
    page.dispatchEvent(new Event("pagehide"));
    await rejected;
    lateMessage({
      data: {
        type: "result",
        output: { text: "late", chunks: [{ text: "late", timestamp: [0, 1] }] },
      },
    });
    expect(worker.terminate).toHaveBeenCalled();
    expect(worker.onmessage).toBeNull();
    expect(localApi.registerLocalTranscript).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("terminates timed-out inference without registering a transcript", async () => {
    const pending = transcribeMediaLocally(asset);
    const rejected = expect(pending).rejects.toMatchObject({
      name: "TimeoutError",
    });
    const worker = await waitForWorker();
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    await rejected;
    expect(worker.terminate).toHaveBeenCalled();
    expect(localApi.registerLocalTranscript).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("never registers a conflicting reply, even when a late result follows", async () => {
    const pending = transcribeMediaLocally(asset);
    const failed = expect(pending).rejects.toMatchObject({
      speechIssue: "word-clock", message: "Speech timings could not be verified for this source.",
    });
    const worker = await waitForWorker();
    worker.onmessage!({ data: { type: "word-clock" } });
    await failed;
    expect(worker.onmessage).toBeNull();
    expect(worker.terminate).toHaveBeenCalledOnce();
    expect(localApi.registerLocalTranscript).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("exposes a translated timing error and keeps the detailed boundary in its cause", async () => {
    const pending = transcribeMediaLocally(asset);
    const failed = pending.catch((error: Error) => error);
    const worker = await waitForWorker();
    worker.onmessage!({ data: { type: "result", output: {
      text: "Wrong", chunks: [{ text: " Wrong", timestamp: [29.98, 29.98] }],
    } } });
    const error = await failed;
    expect(error).toMatchObject({
      message: "Speech timings could not be verified for this source.",
      cause: expect.objectContaining({ message: expect.stringContaining("29.98") }),
    });
    const key = "Speech timings could not be verified for this source.";
    expect((await loadUiLocale("it"))[key]).toBeTruthy();
    expect((await loadUiLocale("it"))[key]).not.toBe(key);
    expect(localApi.registerLocalTranscript).not.toHaveBeenCalled();
  });

  it("retains a multi-language reading without applying a single-language stamp", async () => {
    const pending = transcribeMediaLocally(asset);
    const worker = await waitForWorker();
    worker.onmessage!({data:{
      type:"result", multilingual:true, language:"en",
      output:{ text:"Hi Hola", chunks:[
        {text:"Hi",timestamp:[0.1,0.5]}, {text:" Hola",timestamp:[0.6,0.9]},
      ]},
    }});
    expect((await pending).localRecognition).toEqual({language:"mul",revision:"speech-passages-v2"});
    expect(localApi.registerLocalTranscript).toHaveBeenCalledOnce();
  });
  it("saves measured words and clears the worker and timeout after success", async () => {
    await i18n.init({
      lng: "it",
      resources: { it: { ui: await loadUiLocale("it") } },
      interpolation: { escapeValue: false },
    });
    const progress = vi.fn();
    const pending = transcribeMediaLocally(asset, undefined, undefined, progress);
    const worker = await waitForWorker();
    worker.onmessage!({ data: { type: "progress", percent: 100 } });
    expect(progress).toHaveBeenLastCalledWith(
      "Download del modello vocale · file corrente al 100%"
    );
    worker.onmessage!({ data: { type: "stage", stage: "detecting-language" } });
    expect(progress).toHaveBeenLastCalledWith("Rilevamento della lingua parlata…");
    worker.onmessage!({ data: { type: "stage", stage: "transcribing" } });
    expect(progress).toHaveBeenLastCalledWith(
      "Trascrizione del parlato e rilevamento dei tempi delle parole…"
    );
    expect(localApi.registerLocalTranscript).not.toHaveBeenCalled();
    expect(worker.terminate).not.toHaveBeenCalled();
    worker.onmessage!({
      data: {
        type: "result",
        language: "it",
        output: {
          text: "Ciao",
          chunks: [{ text: " Ciao", timestamp: [0.1, 0.7] }],
        },
      },
    });
    const result = await pending;
    expect(result.localRecognition).toMatchObject({language:"it",revision:expect.any(String)});
    expect(result.segments[0]).toMatchObject({
      text: "Ciao",
      start: 0.1,
      end: 0.7,
      words: [{ text: "Ciao", start: 0.1, end: 0.7 }],
    });
    expect(localApi.registerLocalTranscript).toHaveBeenCalledOnce();
    expect(worker.terminate).toHaveBeenCalled();
    expect(worker.onmessage).toBeNull();
    expect(vi.getTimerCount()).toBe(0);
  });
});
