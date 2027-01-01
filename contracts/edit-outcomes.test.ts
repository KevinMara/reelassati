import { describe, it, expect } from "vitest";
import {
  parseAudienceResponse,
  type SavedAnalyzerReport,
} from "./analyzer-report";
import { analyzerInput } from "./analyzer-return";
import {
  createEmptyWorkspace,
  editApprovalKey,
  type EditOperation,
  type EditProject,
} from "./workspace";
import { parseSocialPost } from "./social-analytics";
import {
  editVersion,
  hasPublishedEdit,
  scopedMedia,
  publishedEditOutcome,
} from "./edit-outcomes";

const scope = {
  ownerId: "operator",
  ownerEmail: "test@example.com",
  brandId: "mine",
};
const createdAt = "2026-03-10T00:00:00.000Z";
const publishedAt = "2026-03-11T00:00:00.000Z";
const updatedAt = "2026-03-12T00:00:00.000Z";
const sha = "7".repeat(64);

function setup() {
  const workspace = createEmptyWorkspace(scope.ownerEmail);
  const a: EditOperation = {
    id: "operation",
    type: "audio",
    label: "Secret",
    reason: "Private",
    start: 0,
    end: 10,
    targetClipIds: ["clip"],
    status: "accepted",
    reviewedAt: createdAt,
    confidence: 1,
    intensity: "light",
  };
  const moved = { ...a, reviewedAt: publishedAt };
  const project: EditProject = {
    id: "job",
    title: "Secret",
    platform: "instagram",
    template: "blank",
    status: "review",
    createdAt,
    updatedAt,
    duration: 10,
    playhead: 0,
    aspectRatio: "9:16",
    proposedChanges: [a, a, moved, { ...a, id: "another", status: "rejected" }],
    undoneAutoEditKeys: [editApprovalKey(a)],
    revisions: [],
    transcript: [],
    qualitySignals: [],
    clips: [
      {
        id: "clip",
        assetId: "raw",
        duration: 10,
        start: 0,
        inPoint: 0,
        outPoint: 10,
        track: "video",
        locked: false,
        label: "Secret",
        color: "#ffd",
      },
    ],
  };
  workspace.projects = [project];
  const asset = {
    id: "final",
    name: "Secret",
    kind: "video",
    createdAt,
    duration: 10,
    size: 803,
    status: "ready",
    url: "external",
    projectId: "job",
    timelineExport: true,
    contentType: "video/mp4",
  } as const;
  workspace.assets = [
    { ...asset, id: "raw", timelineExport: undefined },
    asset,
  ];
  workspace.posts = [
    {
      id: "posted",
      providerPostId: "remote",
      accountIds: ["account"],
      caption: "Private line",
      createdAt,
      publishedAt,
      platforms: ["instagram"],
      hashtags: [],
      status: "published",
      mediaAssetId: "final",
    },
  ];
  workspace.accounts = [
    {
      id: "account",
      providerId: "provider",
      accountName: "Sensitive",
      platform: "instagram",
      status: "connected",
    },
  ];
  const measures = {
    connected: true,
    configured: true,
    syncedAt: updatedAt,
    partial: false,
    posts: [
      parseSocialPost({
        id: "remote",
        content: "Secret",
        platform: "Instagram",
        publishedAt,
        analytics: { lastUpdated: updatedAt, shares: 0, reach: 3200 },
      })!,
    ],
  };
  const version = {
    ...editVersion(scope, workspace, project, "unrated")!,
    delivery: { sha, asset: scopedMedia(scope, asset) },
  };
  const audience = parseAudienceResponse(
    "time_seconds,retention_percent\n0,101\n3,105\n10,31",
    {
      source: "Consent fixture",
      period: "Example",
      sampleSize: 700,
      assetId: asset.id,
      duration: 10,
    }
  );
  const directInput = analyzerInput(scope, asset, "instagram", "receipt", sha);
  const report = {
    assetId: asset.id,
    platform: "instagram",
    duration: 10,
    audience,
    result: {
      directInput,
      provenance: { operation: "video-analysis", recordId: "receipt" },
      coverage: { input: "full-duration-original", durationSeconds: 10 },
      retention: [{ start: 0, end: 4, score: 99 }],
    },
  } as SavedAnalyzerReport;
  workspace.analyzerReports = [report];
  return { workspace, scope: { ...scope }, project, measures, report, version };
}
const observe = ({
  workspace,
  scope,
  measures,
  version,
}: ReturnType<typeof setup>) =>
  publishedEditOutcome(
    true,
    scope,
    workspace,
    version,
    measures,
    Date.parse(updatedAt) + 1
  );

describe("owner-only published outcomes", () => {
  it("keeps decisions, timeline facts, posts and imported audience points separate", () => {
    const x = setup();
    expect(x.version).toMatchObject({
      active: 1,
      undone: 1,
      rejected: 1,
      verdict: "unrated",
    });
    expect(hasPublishedEdit(scope, x.workspace, x.version)).toBe(true);
    expect(
      publishedEditOutcome(false, scope, x.workspace, x.version, x.measures)
    ).toBeUndefined();
    expect(observe(x)).toEqual({
      ageHours: 24,
      reach: 3200,
      shares: 0,
      sharesPerThousand: 0,
      imported: { percent: 105, sample: 700 },
      platform: "instagram",
    });
    expect(JSON.stringify([x.version, observe(x)])).not.toMatch(
      /Secret|Private|Sensitive|@example|remote|receipt|external/
    );
    x.measures.posts[0].metrics.shares = 8;
    expect(observe(x)?.sharesPerThousand).toBe(2.5);
    x.measures.posts[0].metrics.reach = 0;
    expect(observe(x)).toMatchObject({
      reach: 0,
      shares: 8,
      sharesPerThousand: null,
    });
    x.measures.posts[0].metrics.shares = null;
    expect(observe(x)).toMatchObject({
      reach: 0,
      shares: null,
      sharesPerThousand: null,
    });
  });
  const held: Record<string, (x: ReturnType<typeof setup>) => unknown> = {
    "wrong signed owner": x => (x.scope.ownerId = "other"),
    "wrong brand": x => (x.scope.brandId = "other"),
    "foreign workspace": x =>
      (x.workspace.profile.email = "changed@example.com"),
    "missing project": x => (x.workspace.projects = []),
    "only a local render": x => Reflect.deleteProperty(x.version.delivery, "asset"),
    "altered export": x => x.workspace.assets[1].size++,
    "another asset": x => (x.workspace.posts[0].mediaAssetId = "raw"),
    "download never saved": x => delete x.workspace.assets[1].timelineExport,
    unpublished: x => (x.workspace.posts[0].status = "scheduled"),
    "expired account": x => (x.workspace.accounts[0].status = "expired"),
    "multiple linked accounts": x =>
      x.workspace.posts[0].accountIds.push("second"),
    "mixed platforms": x => x.workspace.posts[0].platforms.push("youtube"),
    "second post": x =>
      x.workspace.posts.push({ ...x.workspace.posts[0], id: "second" }),
    "multiple metrics": x => x.measures.posts.push(x.measures.posts[0]),
    "missing provider post ID": x => delete x.workspace.posts[0].providerPostId,
    "mismatched provider post ID": x => (x.measures.posts[0].id = "other"),
    "mismatched platform": x => (x.measures.posts[0].platform = "YouTube"),
    "missing measurement time": x => (x.measures.posts[0].updatedAt = null),
    "prior measurement": x => (x.measures.posts[0].updatedAt = createdAt),
    "future response": x => (x.measures.syncedAt = "2999-01-01"),
    "mismatched post time": x => (x.measures.posts[0].publishedAt = updatedAt),
    "partial snapshot": x => (x.measures.partial = true),
    disconnected: x => (x.measures.connected = false),
  };
  it.each(Object.keys(held))("withholds %s", key => {
    const x = setup();
    held[key](x);
    expect(observe(x)).toBeUndefined();
  });
  it("does not infer audience retention from editorial scores, proxies or neighbouring seconds", () => {
    const checks: ((x: ReturnType<typeof setup>) => unknown)[] = [
      x => delete x.report.audience,
      x => (x.report.audience!.points[1].time = 3.01),
      x => (x.report.audience!.duration = 9.9),
      x => (x.report.result.directInput!.sha256 = "2".repeat(64)),
      x => (x.report.result.directInput!.key = "3".repeat(64)),
      x => (x.report.result.coverage!.input = "full-duration-proxy"),
      x => (x.report.platform = "tiktok"),
      x => x.workspace.analyzerReports!.push(x.report),
    ];
    for (const alter of checks) {
      const x = setup();
      alter(x);
      expect(observe(x)?.imported).toBeUndefined();
      expect(observe(x)?.shares).toBe(0);
    }
  });
});
