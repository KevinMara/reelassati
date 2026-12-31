import { describe, expect, it } from "vitest";
import { createEmptyWorkspace, type Asset, type EditProject } from "@contracts/workspace";
import { EDIT_STYLE_TEMPLATE_LIMIT } from "@contracts/edit-style-template";
import { EDITOR_SAVED_STYLE_LIMIT } from "@contracts/editor-style-library";
import {
  checkedStyleDraft,
  copyStyleDraft,
  newWorkspaceStyle,
  reconcileStyleDraft,
  styleCopyAvailable,
  styleCopySources,
  removeWorkspaceStyle,
  saveWorkspaceStyle,
  selectProjectEditingStyle,
  styleKind,
  workspaceStyles,
  type StyleKind,
} from "./style-workspace";

function draft(kind: StyleKind, id: string = kind) {
  const value = newWorkspaceStyle(kind, id);
  value.value.name = `  My ${kind}  `;
  return value;
}
const empty = () => createEmptyWorkspace("styles@example.com");

describe("concurrent Style edits", () => {
  const asset = (id: string): Asset => ({
    id, name: id, kind: "video", status: "ready", size: 12,
    url: "/signed/old", contentType: "video/mp4", createdAt: "yesterday",
  });

  function native() {
    const style = draft("editing", "native");
    if (style.kind !== "editing") throw new Error("wrong draft");
    style.value.blueprint = {
      version: 1, duration: 2, aspectRatio: "9:16", transcript: [],
      clips: [{ id: "c", assetId: "base", track: "video", start: 0,
        duration: 2, inPoint: 0, outPoint: 2 }] as EditProject["clips"],
    };
    style.value.examples = [
      { id: "example1", name: "Trip", source: "edit", profile: style.value.profile,
        blueprint: { ...style.value.blueprint, clips: [
          { ...style.value.blueprint.clips[0], assetId: "archive" },
        ] } },
      { id: "example2", name: "Direct", source: "reference", assetId: "direct",
        feedback: "adjust", feedbackNotes: "Keep it natural" },
    ];
    const workspace = saveWorkspaceStyle(empty(), style, "create");
    workspace.assets = ["base", "direct", "archive"].map(asset);
    const opened = workspaceStyles(workspace)[0];
    if (opened.kind !== "editing") throw new Error("missing original");
    return { workspace, opened };
  }

  it.each(["editing", "captions", "graphic", "look"] as const)(
    "detects a stale %s save and copies only under a fresh ID",
    kind => {
      const initial = saveWorkspaceStyle(empty(), draft(kind), "create");
      const opened = workspaceStyles(initial)[0];
      const local = structuredClone(opened);
      const remote = structuredClone(opened);
      local.value.name = "My copy";
      remote.value.name = "Latest from another tab";
      const changed = saveWorkspaceStyle(initial, remote, "update");
      expect(checkedStyleDraft(initial, opened, local)).toEqual(local);
      expect(() => checkedStyleDraft(changed, opened, local)).toThrow("changed");
      expect(() => checkedStyleDraft(empty(), opened, local)).toThrow("removed");
      expect(reconcileStyleDraft([opened, opened], opened, local)).toBeUndefined();
      const sources = styleCopySources(changed.assets, local);
      const copy = copyStyleDraft(changed, local, sources, "new-style");
      const saved = saveWorkspaceStyle(changed, copy, "create");
      expect(workspaceStyles(saved)).toEqual([remote, copy]);
      expect(saved.projects).toBe(changed.projects);
      expect(saved.jobs).toBe(changed.jobs);
      expect(() => saveWorkspaceStyle(saved, copy, "create")).toThrow("exists");
    }
  );

  it("merges only the late link on an otherwise unchanged native Style", () => {
    const { workspace, opened } = native();
    const local = structuredClone(opened);
    local.value.name = "Local";
    const remote = structuredClone(opened);
    remote.value.referenceAssetId = "mp4";
    const completed = saveWorkspaceStyle(workspace, remote, "update");
    expect(checkedStyleDraft(completed, opened, local).value).toMatchObject({
      name: "Local", referenceAssetId: "mp4",
    });
    remote.value.examples![1].feedback = "exclude";
    expect(() => checkedStyleDraft(
      saveWorkspaceStyle(completed, remote, "update"), opened, local
    )).toThrow("changed");
    local.value.referenceAssetId = "another";
    expect(() => checkedStyleDraft(completed, opened, local)).toThrow("changed");
  });

  it("keeps a direct recording, but detaches an old generated MP4 and all nested decisions", () => {
    const { workspace, opened } = native();
    opened.value.referenceAssetId = "preview";
    const sources = styleCopySources(workspace.assets, opened);
    const copy = copyStyleDraft(workspace, opened, sources, "new");
    if (copy.kind !== "editing") throw new Error("wrong draft");
    expect(copy.value.referenceAssetId).toBeUndefined();
    expect(copy.value.examples).toEqual(opened.value.examples);
    copy.value.examples![1].feedback = "exclude";
    expect(opened.value.examples![1].feedback).toBe("adjust");
    expect(opened.value.referenceAssetId).toBe("preview");
    delete opened.value.blueprint;
    opened.value.source = "reference";
    opened.value.referenceAssetId = "direct";
    const direct = copyStyleDraft(workspace, opened, styleCopySources(workspace.assets, opened), "new");
    expect(direct.value).toMatchObject({ referenceAssetId: "direct" });
    const replaced = structuredClone(opened);
    replaced.value.referenceAssetId = "another";
    expect(reconcileStyleDraft([replaced], opened, opened)).toBeUndefined();
  });

  it.each(["base", "archive", "direct"])(
    "requires the original %s file at the actual copy, even after another field edit",
    id => {
      const { workspace, opened } = native();
      const sources = styleCopySources(workspace.assets, opened);
      workspace.assets = workspace.assets.map(a => ({ ...a, url: "/fresh", name: "Renamed" }));
      expect(styleCopyAvailable(workspace.assets, opened, sources)).toBe(true);
      const rest = workspace.assets.filter(a => a.id !== id);
      for (const files of [
        [], [{ ...asset(id), status: "processing" as const }],
        [{ ...asset(id), size: 24 }], [{ ...asset(id), createdAt: "today" }],
        [asset(id), asset(id)],
      ]) {
        const current = { ...workspace, assets: [...rest, ...files] };
        const pinned = styleCopySources(current.assets, opened, sources);
        expect(styleCopyAvailable(current.assets, opened, pinned)).toBe(false);
        expect(() => copyStyleDraft(current, opened, pinned, "new")).toThrow("unavailable");
      }
    }
  );

  it("permits explicitly removing an unavailable example and adding a fresh one", () => {
    const { workspace, opened } = native();
    const sources = styleCopySources(workspace.assets, opened);
    workspace.assets = workspace.assets.filter(a => a.id !== "direct");
    expect(styleCopyAvailable(workspace.assets, opened, sources)).toBe(false);
    opened.value.examples!.pop();
    const remaining = styleCopySources(workspace.assets, opened, sources);
    expect(styleCopyAvailable(workspace.assets, opened, remaining)).toBe(true);
    workspace.assets.push(asset("new-recording"));
    opened.value.examples!.push({
      id: "new", name: "New", source: "reference", assetId: "new-recording",
    });
    const refreshed = styleCopySources(workspace.assets, opened, remaining);
    expect(styleCopyAvailable(workspace.assets, opened, refreshed)).toBe(true);
  });
});

describe("style workspace persistence", () => {
  it.each(["editing", "captions", "graphic", "look"] as const)(
    "creates and round-trips a %s style in its existing library",
    kind => {
      const original = empty();
      const saved = saveWorkspaceStyle(original, draft(kind), "create");
      const restored = workspaceStyles(JSON.parse(JSON.stringify(saved)));
      expect(restored).toHaveLength(1);
      expect(styleKind(restored[0])).toBe(kind);
      expect(restored[0].value.name).toBe(`My ${kind}`);
      expect(
        kind === "editing" ? saved.editorStyles : saved.editStyleTemplates
      ).toBeUndefined();
      expect(original.editorStyles).toBeUndefined();
      expect(original.editStyleTemplates).toBeUndefined();
      expect(saved.projects).toBe(original.projects);
    }
  );

  it.each(["editing", "captions", "graphic", "look"] as const)(
    "updates a %s style without erasing the other library or changing its ID",
    kind => {
      const first = saveWorkspaceStyle(
        empty(),
        draft("editing", "same-id"),
        "create"
      );
      const saved = saveWorkspaceStyle(
        first,
        draft(kind === "editing" ? "graphic" : kind, "same-id"),
        "create"
      );
      const selected = workspaceStyles(saved).find(
        style => styleKind(style) === kind
      )!;
      selected.value.name = "Revised style";
      const updated = saveWorkspaceStyle(saved, selected, "update");
      expect(workspaceStyles(updated)).toHaveLength(2);
      expect(
        workspaceStyles(updated).find(style => styleKind(style) === kind)?.value
      ).toMatchObject({ id: "same-id", name: "Revised style" });
      expect(
        kind === "editing" ? updated.editorStyles : updated.editStyleTemplates
      ).toBe(
        kind === "editing" ? saved.editorStyles : saved.editStyleTemplates
      );
    }
  );

  it("preserves complete editing settings and a graphic's animation when renaming", () => {
    const editing = draft("editing");
    if (editing.kind !== "editing") throw new Error("wrong draft");
    editing.value.source = "reference";
    editing.value.profile.shotSeconds = { short: 1, typical: 3, long: 9 };
    editing.value.profile.graphicTreatment = {
      kinds: ["callout"],
      palette: ["#123456"],
      animations: ["slide"],
      compositions: ["lower-third"],
      typicalSize: 8,
    };
    editing.value.profile.captionTreatment = {
      preset: "word-pop",
      appearance: { activeColor: "#ABCDEF" },
    };
    editing.value.profile.grade = {
      brightness: 0.1,
      saturation: 1.3,
      contrast: 1.1,
      temperature: 0.3,
    };
    const graphic = draft("graphic");
    if (graphic.kind !== "element" || graphic.value.type !== "graphic")
      throw new Error("wrong draft");
    graphic.value.graphic.motion = [
      { at: 0, x: 10, y: 10, scale: 1, rotation: 0 },
      { at: 1, x: 80, y: 60, scale: 1.5, rotation: 10, easing: "ease-out" },
    ];
    graphic.value.graphicDuration = 95;
    let workspace = saveWorkspaceStyle(
      saveWorkspaceStyle(empty(), editing, "create"),
      graphic,
      "create"
    );
    const before = workspaceStyles(workspace);
    for (const item of before)
      workspace = saveWorkspaceStyle(
        workspace,
        { ...item, value: { ...item.value, name: "Renamed" } } as typeof item,
        "update"
      );
    expect(workspace.editStyleTemplates?.[0]).toMatchObject({
      source: "reference",
      profile: editing.value.profile,
    });
    expect(workspace.editorStyles?.[0]).toMatchObject({
      graphicDuration: 95,
      graphic: { motion: graphic.value.graphic.motion },
    });
  });

  it("allows updates at the limit and rejects new, duplicate, missing and mismatched styles", () => {
    let workspace = empty();
    for (let index = 0; index < EDITOR_SAVED_STYLE_LIMIT; index++)
      workspace = saveWorkspaceStyle(
        workspace,
        draft("captions", `caption-${index}`),
        "create"
      );
    expect(() =>
      saveWorkspaceStyle(workspace, draft("look", "overflow"), "create")
    ).toThrow("room");
    expect(() =>
      saveWorkspaceStyle(workspace, draft("captions", "caption-0"), "create")
    ).toThrow("already exists");
    expect(() =>
      saveWorkspaceStyle(workspace, draft("captions", "missing"), "update")
    ).toThrow("removed");
    expect(() =>
      saveWorkspaceStyle(workspace, draft("look", "caption-0"), "update")
    ).toThrow("changed");
    expect(
      saveWorkspaceStyle(workspace, draft("captions", "caption-0"), "update")
        .editorStyles
    ).toHaveLength(EDITOR_SAVED_STYLE_LIMIT);
    for (let index = 0; index < EDIT_STYLE_TEMPLATE_LIMIT; index++)
      workspace = saveWorkspaceStyle(
        workspace,
        draft("editing", `editing-${index}`),
        "create"
      );
    expect(() =>
      saveWorkspaceStyle(workspace, draft("editing", "overflow"), "create")
    ).toThrow("room");
    expect(
      saveWorkspaceStyle(workspace, draft("editing", "editing-0"), "update")
        .editStyleTemplates
    ).toHaveLength(EDIT_STYLE_TEMPLATE_LIMIT);
  });

  it("rejects empty names and deletes only from the intended library", () => {
    expect(() =>
      saveWorkspaceStyle(
        empty(),
        newWorkspaceStyle("captions", "invalid"),
        "create"
      )
    ).toThrow("name");
    const editing = draft("editing", "shared");
    const workspace = saveWorkspaceStyle(
      saveWorkspaceStyle(empty(), editing, "create"),
      draft("captions", "shared"),
      "create"
    );
    const removed = removeWorkspaceStyle(workspace, editing);
    expect(removed.editStyleTemplates).toEqual([]);
    expect(removed.editorStyles).toBe(workspace.editorStyles);
  });

  it("clears the active direct reference only when opening a saved Style on that project", () => {
    const workspace = saveWorkspaceStyle(empty(), draft("editing"), "create");
    workspace.projects = [
      { id: "chosen", clips: [], referenceStyleBrief: "Direct pacing",
        lastCommand: "Keep my opening", proposedChanges: [{ id: "pending" }] },
      { id: "other", clips: [], referenceStyleBrief: "Separate example" },
    ] as unknown as EditProject[];
    expect(() => selectProjectEditingStyle(workspace, "missing", "chosen")).toThrow("changed");
    const next = selectProjectEditingStyle(workspace, "editing", "chosen");
    expect(workspace.projects[0].referenceStyleBrief).toBe("Direct pacing");
    expect(next.projects[0].referenceStyleBrief).toBeUndefined();
    expect(next.projects[0].lastCommand).toBe("Keep my opening");
    expect(next.projects[0].proposedChanges).toBe(workspace.projects[0].proposedChanges);
    expect(next.projects[1]).toBe(workspace.projects[1]);
    const reopened = JSON.parse(JSON.stringify(next)).projects[0];
    expect(reopened.editStyleTemplate.id).toBe("editing");
    expect(reopened).not.toHaveProperty("referenceStyleBrief");
  });

  it("attaches a detached saved profile only to the chosen project and never runs an edit", () => {
    const workspace = saveWorkspaceStyle(empty(), draft("editing"), "create");
    workspace.projects = [
      { id: "chosen", title: "Chosen", clips: [] },
      { id: "other", title: "Other", clips: [] },
    ] as unknown as EditProject[];
    const next = selectProjectEditingStyle(workspace, "editing", "chosen");
    expect(next.projects[0].editStyleTemplate).toEqual(
      workspace.editStyleTemplates?.[0]
    );
    expect(next.projects[0].editStyleTemplate).not.toBe(
      workspace.editStyleTemplates?.[0]
    );
    expect(next.projects[0].clips).toBe(workspace.projects[0].clips);
    expect(next.projects[1]).toBe(workspace.projects[1]);
    expect(next.jobs).toBe(workspace.jobs);
    expect(() =>
      selectProjectEditingStyle(workspace, "missing", "chosen")
    ).toThrow("changed");
    expect(() =>
      selectProjectEditingStyle(workspace, "editing", "missing")
    ).toThrow("changed");
  });
});
