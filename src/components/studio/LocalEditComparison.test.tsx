import { beforeEach, describe, it, expect, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";
import { createEmptyWorkspace, type EditProject } from "@contracts/workspace";
import {
  createLocalEditComparison,
  LocalEdits,
} from "@/lib/local-edit-comparison";
import {
  LocalEditComparison,
  PublishedEditComparison,
} from "./LocalEditComparison";
import { libraryExportSource } from "@/lib/register-library-export";
import { editOutcomesUi } from "@/lib/i18n/locales/ui-edit-outcomes";
import { INTERFACE_LANGUAGE_CODES } from "@contracts/interface-language";

const current = vi.hoisted(() => ({
  user: { id: "owner", email: "owner@example.com" },
  brand: "first",
}));
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ user: current.user }) }));
vi.mock("@/lib/workspace-scope", () => ({
  selectedBrand: () => current.brand,
}));
vi.mock("@/lib/i18n/ui", () => ({
  getUiLocale: () => "en",
  useUiText: () => (text: string) => text,
}));
vi.mock("@/providers/workspace", () => ({
  useWorkspace: () => ({ workspace, getWorkspaceSnapshot: () => workspace }),
}));

const workspace = createEmptyWorkspace("owner@example.com");
const stamp = "2026-03-01T10:00:00Z";
const project: EditProject = {
  id: "private-project",
  title: "Sensitive",
  duration: 4,
  platform: "instagram",
  createdAt: stamp,
  template: "blank",
  status: "editing",
  updatedAt: stamp,
  playhead: 0,
  aspectRatio: "9:16",
  transcript: [],
  proposedChanges: [],
  revisions: [],
  qualitySignals: [],
  clips: [
    {
      id: "clip",
      assetId: "video",
      duration: 4,
      inPoint: 0,
      outPoint: 4,
      start: 0,
      track: "video",
      locked: false,
      label: "Raw",
      color: "#111",
    },
  ],
};
const scope = {
  ownerId: "owner",
  ownerEmail: "owner@example.com",
  brandId: "first",
};
const asset = {
  id: "saved",
  kind: "video",
  name: "Private",
  url: "Sensitive",
  createdAt: stamp,
  status: "ready",
  duration: 4,
  projectId: project.id,
  size: 2,
  contentType: "video/mp4",
  timelineExport: true,
} as const;
const delivery = () => ({
  source: libraryExportSource(project, workspace.assets),
  scope,
  asset,
  file: new Blob(["AB"], { type: "video/mp4" }),
});
const session = createLocalEditComparison();
const panel = () =>
  renderToStaticMarkup(
    <MemoryRouter>
      <LocalEdits.Provider value={session}>
        <LocalEditComparison project={project} delivery={delivery} />
        <PublishedEditComparison
          result={{
            posts: [],
            syncedAt: stamp,
            configured: true,
            connected: true,
            partial: false,
          }}
        />
      </LocalEdits.Provider>
    </MemoryRouter>
  );
beforeEach(() => {
  workspace.assets = [
    { ...asset, id: "video", timelineExport: undefined },
    asset,
  ];
  workspace.posts = [];
  workspace.projects = [project];
  workspace.accounts = [];
  session.clear();
  current.user.id = "owner";
  current.brand = "first";
});
describe("private comparison surfaces", () => {
  it("shows a folded permission statement and records nothing on render", () => {
    const text = panel();
    expect(text).toContain("Compare edits privately");
    expect(text).toContain("No upload or training");
    expect(text).toContain("ph-no-capture");
    expect(text).not.toMatch(
      /<details[^>]*open|Sensitive|@example|Show matching post|private-project/
    );
    expect(session.read()).toEqual([]);
  });
  it("shows a scoped decision and hides it on account or brand change", async () => {
    await session.record({
      consent: true,
      project,
      verdict: "corrected",
      signal: new AbortController().signal,
      current: () => ({ scope, workspace }),
      delivery,
    });
    expect(panel()).toContain("Saved to Library");
    expect(panel()).not.toContain("Show matching post");
    workspace.posts = [
      {
        id: "post",
        providerPostId: "remote",
        accountIds: ["account"],
        caption: "Private line",
        createdAt: stamp,
        publishedAt: stamp,
        platforms: ["instagram"],
        hashtags: [],
        status: "published",
        mediaAssetId: "saved",
      },
    ];
    workspace.accounts = [
      {
        id: "account",
        providerId: "x",
        accountName: "Sensitive",
        status: "connected",
        platform: "instagram",
      },
    ];
    const known = panel();
    expect(known).toContain("Show matching post");
    expect(known).not.toMatch(
      /Sensitive|Private line|Imported retention|providerPost|@example/
    );
    current.brand = "other";
    expect(panel()).not.toMatch(/Saved to Library|Show matching post/);
    current.brand = "first";
    current.user.id = "other";
    expect(panel()).not.toMatch(/Saved to Library|Show matching post/);
    current.user.id = "owner";
    session.clear();
    expect(panel()).not.toMatch(/Saved to Library|Show matching post/);
  });
  it("retains every translated placeholder", () => {
    for (const lang of INTERFACE_LANGUAGE_CODES) {
      expect(Object.keys(editOutcomesUi[lang])).toEqual(
        Object.keys(editOutcomesUi.en)
      );
      for (const [key, value] of Object.entries(editOutcomesUi[lang])) {
        expect(value.trim()).toBeTruthy();
        expect(value.match(/\{\{\w+\}\}/g)?.sort()).toEqual(
          key.match(/\{\{\w+\}\}/g)?.sort()
        );
      }
    }
  });
});
