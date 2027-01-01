import { describe, expect, it } from "vitest";
import { createEmptyWorkspace, type EditProject } from "@contracts/workspace";
import {
  autonomousPlanCacheKey,
  autonomousQuoteKey,
  optionalMediaQuote,
  createAutonomousPlanCache,
  type AutonomousPlanCacheInput,
  type AutonomousPlanResult,
} from "./autonomous-plan-cache";
import { preflightAutonomousPlan } from "./autonomous-execution";

function fixture() {
  const workspace = createEmptyWorkspace("owner@example.test");
  const input: AutonomousPlanCacheInput = {
    scope: {
      ownerId: "owner",
      ownerEmail: workspace.profile.email,
      brandId: "brand",
    },
    project: {
      id: "project",
      title: "Original",
      platform: "instagram",
      duration: 4,
      aspectRatio: "9:16",
      frameRate: 30,
      playhead: 0,
      activeAssetId: "source",
      updatedAt: "before",
      clips: [
        {
          id: "clip",
          assetId: "source",
          track: "video",
          start: 0,
          duration: 4,
          inPoint: 0,
          outPoint: 4,
        },
      ],
      transcript: [],
      proposedChanges: [],
      sourceSpeech: [
        {
          assetId: "source",
          segments: [{ id: "word", start: 0, end: 1, text: "Observed speech" }],
        },
      ],
      sourceReviews: [
        {
          assetId: "source",
          reviewedAt: "before",
          summary: "Observed source",
          captions: "absent",
          audio: "present",
        },
      ],
      revisions: [],
      revisionIndex: 0,
    } as unknown as EditProject,
    assets: [
      {
        id: "source",
        kind: "video",
        name: "Source.mp4",
        size: 100,
        duration: 4,
        url: "/source.mp4",
        contentType: "video/mp4",
        status: "ready",
        createdAt: "before",
      },
    ],
    brandKit: workspace.brandKit,
    savedReports: [],
    contentLanguage: "en",
    uiLocale: "it",
    options: {
      model: "moonshotai/kimi-k3",
      effort: "max",
      stock: true,
      style: "Natural",
      referenceBrief: "Original reference",
      durationMode: "none",
      minimumDuration: "2",
      maximumDuration: "4",
      automaticDuration: true,
      captions: true,
      images: 0,
      videos: 0,
    },
  };
  const result: AutonomousPlanResult = {
    summary: "Signed plan",
    changes: [
      {
        id: "cue",
        type: "sound",
        label: "Cue",
        reason: "Observed completion",
        start: 2,
        end: 3,
        confidence: 1,
        intensity: "light",
        targetClipIds: [],
        status: "proposed",
        parameters: { assetId: "catalog:missing", sourceIn: 0 },
      },
    ],
    stockMedia: [],
    provenance: {
      recordId: "signed-plan",
      origin: "ai-assisted",
      operation: "edit-planning",
      provider: "Provider",
      model: "moonshotai/kimi-k3",
      generatedAt: "before",
      policyVersion: "policy",
      marking: {
        scheme: "reelassati-provenance-v1",
        method: "signed-record+sha256-fingerprint",
        status: "verified",
      },
    },
  };
  result.changes[0].provenance = result.provenance;
  const working = structuredClone(input.project);
  working.sourceReviews![0].reviewedAt = "prepared-once";
  return { input, result, working };
}

describe("manual same-input plan recovery", () => {
  it("can resume measured legacy footage across a server read without accepting another source", () => {
    const { input, result, working } = fixture();
    const { duration, ...video } = input.assets[0];
    const measured = { ...video, favorite: false, duration, width: 720, height: 1280 };
    const stored = { ...video, duration, width: 720, height: 1280, favorite: false };
    const key = (asset: typeof measured) => autonomousPlanCacheKey({ ...input, assets: [asset] });
    expect(JSON.stringify(measured)).not.toBe(JSON.stringify(stored));
    expect(key(measured)).toBe(key(stored));
    expect(autonomousQuoteKey(key(measured))).toBe(autonomousQuoteKey(key(stored)));
    const cache = createAutonomousPlanCache();
    cache.write(key(measured), working, result);
    expect(cache.read(key(stored))?.result).toEqual(result);
    for (const change of [
      { duration: 4.001 }, { width: 721 }, { height: 1279 }, { favorite: true },
      { size: 101 }, { id: "another" }, { createdAt: "replaced" }, { url: "/other.mp4" },
    ]) {
      const replacement = key({ ...stored, ...change });
      expect(replacement).not.toBe(key(measured));
      expect(autonomousQuoteKey(replacement)).not.toBe(autonomousQuoteKey(key(measured)));
    }
  });

  it("matches the first authenticated read of a new upload without hiding a genuine change", () => {
    const { input, result, working } = fixture();
    const [asset] = input.assets;
    const upload = { ...asset, duration: 59.387, width: 1920, height: 1080 };
    delete upload.favorite;
    const key = (favorite?: boolean) => autonomousPlanCacheKey({
      ...input, assets: [favorite === undefined ? upload : { ...upload, favorite }],
    });
    const cache = createAutonomousPlanCache();
    cache.write(key(), working, result);
    expect(cache.read(key(false))?.result).toEqual(result);
    expect(autonomousQuoteKey(key())).toBe(autonomousQuoteKey(key(false)));
    expect(cache.has(key(true))).toBe(false);
    expect(autonomousQuoteKey(key(true))).not.toBe(autonomousQuoteKey(key(false)));
  });

  it("allows only a cost-free narrowing of the same preparation and plan", () => {
    const { input } = fixture();
    const key = (generateMedia:boolean,extra={}) => autonomousPlanCacheKey({
      ...input,options:{...input.options,generateMedia,...extra}
    });
    const prior = {key:key(true),minimum:0};
    expect(optionalMediaQuote(prior,key(false))).toBe(true);
    expect(optionalMediaQuote({...prior,minimum:5},key(false))).toBe(false);
    expect(optionalMediaQuote({...prior,recovered:true},key(false))).toBe(false);
    expect(optionalMediaQuote({...prior,key:key(false)},key(true))).toBe(false);
    expect(optionalMediaQuote(prior,key(false,{style:"different"}))).toBe(false);
    expect(optionalMediaQuote(prior,key(false,{stock:"new"}))).toBe(false);
  });
  it("invalidates plans produced before source-linked editorial coverage", () => {
    const { input } = fixture();
    expect(JSON.parse(autonomousPlanCacheKey(input)).planningContract).toBe(
      "scene-stock-lut-v2"
    );
  });
  it("binds a quote to its accepted checkpoints instead of concurrent timeline or Library changes", () => {
    const { input } = fixture();
    const accepted = structuredClone(input);
    accepted.project.sourceReviews![0].reviewedAt = "checkpointed-review";
    const planKey = autonomousPlanCacheKey(accepted);
    const quoteKey = autonomousQuoteKey(planKey);
    const visibleKey = (value: AutonomousPlanCacheInput) =>
      autonomousPlanCacheKey({
        ...value,
        scope: { ...value.scope, ownerId: value.scope.ownerEmail },
      });
    expect(quoteKey).toBe(visibleKey(accepted));
    expect(quoteKey).not.toBe(visibleKey(input));
    const concurrent = structuredClone(accepted);
    concurrent.project.clips[0].start = 2;
    expect(quoteKey).not.toBe(visibleKey(concurrent));
    concurrent.project = structuredClone(accepted.project);
    concurrent.assets[0].name = "Changed while planning.mp4";
    expect(quoteKey).not.toBe(visibleKey(concurrent));
    expect(autonomousQuoteKey(planKey)).toBe(quoteKey);
  });
  it("reports reusable planning without consuming or invalidating the cached response", () => {
    const { input, result, working } = fixture();
    const cache = createAutonomousPlanCache();
    const key = autonomousPlanCacheKey(input);
    expect(cache.has(key)).toBe(false);
    cache.write(key, working, result);
    expect(cache.has("other-inputs")).toBe(false);
    expect(cache.has(key)).toBe(true);
    expect(cache.read(key)?.result).toEqual(result);
    cache.clear();
    expect(cache.has(key)).toBe(false);
  });
  it("retains the completed signed response and prepared evidence after local preflight fails", () => {
    const { input, result, working } = fixture();
    const cache = createAutonomousPlanCache();
    const key = autonomousPlanCacheKey(input);
    cache.write(key, working, result);
    expect(() =>
      preflightAutonomousPlan(working, result.changes, input.assets)
    ).toThrow();
    const retry = cache.read(autonomousPlanCacheKey(structuredClone(input)));
    expect(retry?.working.sourceReviews?.[0].reviewedAt).toBe("prepared-once");
    expect(retry?.result).toEqual(result);
    expect(retry?.result.changes[0].provenance?.recordId).toBe("signed-plan");
  });

  it("isolates the signed recommendation from source objects and execution copies", () => {
    const { input, result, working } = fixture();
    const cache = createAutonomousPlanCache();
    const key = autonomousPlanCacheKey(input);
    cache.write(key, working, result);
    result.changes[0].end = 100;
    working.sourceReviews![0].summary = "Mutated after capture";
    const retry = cache.read(key)!;
    retry.result.changes[0].parameters!.assetId = "resolved-upload";
    retry.result.changes[0].end = 2.5;
    retry.working.sourceSpeech![0].segments[0].text =
      "Mutated during execution";
    const next = cache.read(key)!;
    expect(next.result.changes[0]).toMatchObject({
      end: 3,
      parameters: { assetId: "catalog:missing" },
      provenance: { recordId: "signed-plan" },
    });
    expect(next.working.sourceReviews![0].summary).toBe("Observed source");
    expect(next.working.sourceSpeech![0].segments[0].text).toBe(
      "Observed speech"
    );
  });

  const changes: Array<[string, (input: AutonomousPlanCacheInput) => void]> = [
    [
      "owner identity",
      i => {
        i.scope.ownerId = "other";
      },
    ],
    [
      "owner email",
      i => {
        i.scope.ownerEmail = "other@example.test";
      },
    ],
    [
      "brand",
      i => {
        i.scope.brandId = "other";
      },
    ],
    [
      "project",
      i => {
        i.project.id = "other";
      },
    ],
    [
      "timeline",
      i => {
        i.project.clips[0].start = 1;
      },
    ],
    [
      "history",
      i => {
        i.project.revisionIndex = 1;
      },
    ],
    [
      "source bytes",
      i => {
        i.assets[0].size = 101;
      },
    ],
    [
      "source duration",
      i => {
        i.assets[0].duration = 3;
      },
    ],
    [
      "source location",
      i => {
        i.assets[0].url = "/replaced.mp4";
      },
    ],
    [
      "library",
      i => {
        i.assets.push({ ...i.assets[0], id: "other" });
      },
    ],
    [
      "observations",
      i => {
        i.project.sourceReviews![0].summary = "Different observation";
      },
    ],
    [
      "speech evidence",
      i => {
        i.project.sourceSpeech![0].segments[0].text = "Different words";
      },
    ],
    [
      "saved evidence",
      i => {
        i.savedReports = undefined;
      },
    ],
    [
      "brand direction",
      i => {
        i.brandKit.voice = "Different voice";
      },
    ],
    [
      "content language",
      i => {
        i.contentLanguage = "fr";
      },
    ],
    [
      "interface language",
      i => {
        i.uiLocale = "de";
      },
    ],
    ...[
      "model",
      "effort",
      "style",
      "referenceBrief",
      "durationMode",
      "minimumDuration",
      "maximumDuration",
    ].map(
      key =>
        [
          key,
          (i: AutonomousPlanCacheInput) => {
            i.options[key] = "changed";
          },
        ] as [string, (input: AutonomousPlanCacheInput) => void]
    ),
    ...["stock", "automaticDuration", "captions"].map(
      key =>
        [
          key,
          (i: AutonomousPlanCacheInput) => {
            i.options[key] = false;
          },
        ] as [string, (input: AutonomousPlanCacheInput) => void]
    ),
    ...["images", "videos"].map(
      key =>
        [
          key,
          (i: AutonomousPlanCacheInput) => {
            i.options[key] = 1;
          },
        ] as [string, (input: AutonomousPlanCacheInput) => void]
    ),
  ];
  it.each(changes)(
    "invalidates and discards reuse after a change to %s",
    (_, change) => {
      const { input, result, working } = fixture();
      const cache = createAutonomousPlanCache();
      const originalKey = autonomousPlanCacheKey(input);
      cache.write(originalKey, working, result);
      change(input);
      expect(cache.read(autonomousPlanCacheKey(input))).toBeUndefined();
      expect(cache.read(originalKey)).toBeUndefined();
    }
  );

  it("ignores navigation while explicit clearing ends recovery", () => {
    const { input, result, working } = fixture();
    const cache = createAutonomousPlanCache();
    const key = autonomousPlanCacheKey(input);
    cache.write(key, working, result);
    input.project.playhead = 2;
    input.project.activeAssetId = "another-preview";
    input.project.updatedAt = "later";
    expect(cache.read(autonomousPlanCacheKey(input))?.result.summary).toBe(
      "Signed plan"
    );
    cache.clear();
    expect(cache.read(key)).toBeUndefined();
  });
});
