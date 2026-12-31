import {
  EDIT_STYLE_TEMPLATE_LIMIT,
  normalizeEditStyleTemplate,
  normalizeEditStyleTemplates,
  EDIT_STYLE_EXAMPLE_LIMIT,
  captureEditStyle,
  editStyleSourceAssetIds,
  type EditStyleExample,
  type EditStyleTemplate,
} from "@contracts/edit-style-template";
import {
  EDITOR_SAVED_STYLE_LIMIT,
  normalizeEditorSavedStyle,
  normalizeEditorSavedStyles,
  type EditorSavedStyle,
} from "@contracts/editor-style-library";
import { normalizeGraphic } from "@contracts/motion-graphics";
import { normalizeVisual } from "@contracts/clip-visual";
import { captureEditBlueprint } from "@contracts/edit-template-blueprint";
import type {
  Asset,
  EditProject,
  WorkspaceDocument,
} from "@contracts/workspace";

export type StyleKind = "editing" | "captions" | "graphic" | "look";
export type WorkspaceStyle =
  | { kind: "editing"; value: EditStyleTemplate }
  | { kind: "element"; value: EditorSavedStyle };

export function styleKind(style: WorkspaceStyle): StyleKind {
  return style.kind === "editing" ? "editing" : style.value.type;
}

export function addStyleExample(
  template: EditStyleTemplate,
  example: EditStyleExample
): EditStyleTemplate {
  const examples = template.examples ?? [];
  if (
    examples.some(
      item =>
        item.id === example.id ||
        (example.assetId && item.assetId === example.assetId)
    )
  )
    throw new Error("This example is already in the style.");
  if (examples.length >= EDIT_STYLE_EXAMPLE_LIMIT)
    throw new Error("Remove an example before adding another.");
  return { ...template, examples: [...examples, structuredClone(example)] };
}

export function projectStyleExample(
  project: EditProject,
  id: string
): EditStyleExample {
  return {
    id,
    name: project.title.slice(0, 240),
    source: "edit",
    projectId: project.id,
    profile: captureEditStyle(project),
    blueprint: captureEditBlueprint(project),
  };
}

export function assetStyleExample(asset: Asset, id: string): EditStyleExample {
  if (asset.kind !== "video" || asset.status !== "ready")
    throw new Error("Choose a video file.");
  return {
    id,
    name: asset.name.slice(0, 240),
    source: "reference",
    assetId: asset.id,
  };
}

export function filterWorkspaceStyles(
  styles: WorkspaceStyle[],
  filters: {
    query?: string;
    kind?: string;
    folder?: string;
    contentType?: string;
    language?: string;
  }
): WorkspaceStyle[] {
  const query = filters.query?.trim().toLocaleLowerCase() ?? "";
  return styles.filter(style => {
    const metadata = style.value;
    return (
      (!filters.kind || styleKind(style) === filters.kind) &&
      (!filters.folder ||
        (filters.folder === "__unfiled__"
          ? !metadata.folder
          : metadata.folder === filters.folder)) &&
      (!filters.contentType || metadata.contentType === filters.contentType) &&
      (!filters.language || metadata.language === filters.language) &&
      (!query ||
        [
          metadata.name,
          metadata.folder,
          metadata.contentType,
          metadata.language,
          ...(style.kind === "editing"
            ? (style.value.examples?.map(example => example.name) ?? [])
            : []),
        ]
          .filter(Boolean)
          .join(" ")
          .toLocaleLowerCase()
          .includes(query))
    );
  });
}

export function workspaceStyles(
  workspace: WorkspaceDocument
): WorkspaceStyle[] {
  return [
    ...normalizeEditStyleTemplates(workspace.editStyleTemplates).map(value => ({
      kind: "editing" as const,
      value,
    })),
    ...normalizeEditorSavedStyles(workspace.editorStyles).map(value => ({
      kind: "element" as const,
      value,
    })),
  ];
}

export function newWorkspaceStyle(kind: StyleKind, id: string): WorkspaceStyle {
  if (kind === "editing")
    return {
      kind: "editing",
      value: {
        id,
        name: "",
        source: "edit",
        profile: {
          version: 1,
          traits: {
            pacing: "balanced",
            framing: "mixed",
            color: "natural",
            motion: "subtle",
            transitions: "cuts",
            captions: "phrase",
            graphics: "minimal",
            sound: "speech-led",
          },
          shotSeconds: null,
          graphicsPerMinute: null,
        },
      },
    };
  if (kind === "captions")
    return {
      kind: "element",
      value: {
        id,
        name: "",
        type: kind,
        captionStyle: "classic",
        captionAppearance: {},
      },
    };
  if (kind === "graphic")
    return {
      kind: "element",
      value: {
        id,
        name: "",
        type: kind,
        graphic: normalizeGraphic({
          kind: "text",
          text: "",
          animation: "fade",
        })!,
        graphicDuration: 3,
      },
    };
  return {
    kind: "element",
    value: {
      id,
      name: "",
      type: kind,
      settings: {
        brightness: 0,
        contrast: 1,
        saturation: 1,
        fit: "contain",
        visual: normalizeVisual({}),
      },
    },
  };
}

/** A detached MP4 may finish between opening the editor and saving.
 * Only the preview of an unchanged native archive can be merged silently. */
export function reconcileStyleDraft(
  library: WorkspaceStyle[],
  opened: WorkspaceStyle,
  draft: WorkspaceStyle
): WorkspaceStyle | undefined {
  const matches = library.filter(
    style => style.kind === opened.kind && style.value.id === opened.value.id
  );
  if (
    matches.length !== 1 ||
    draft.kind !== opened.kind ||
    draft.value.id !== opened.value.id ||
    styleKind(draft) !== styleKind(opened)
  ) return;
  const current = matches[0];
  if (current === opened || JSON.stringify(current) === JSON.stringify(opened))
    return draft;
  if (
    current.kind === "editing" &&
    opened.kind === "editing" &&
    opened.value.blueprint &&
    draft.kind === "editing"
  ) {
    const { referenceAssetId: previous, ...original } = opened.value;
    const { referenceAssetId, ...latest } = current.value;
    if (
      draft.value.referenceAssetId === previous &&
      JSON.stringify(original) === JSON.stringify(latest)
    ) return { ...draft, value: { ...draft.value, referenceAssetId } };
  }
}

export function checkedStyleDraft(
  workspace: WorkspaceDocument,
  opened: WorkspaceStyle,
  draft: WorkspaceStyle
): WorkspaceStyle {
  const library = workspaceStyles(workspace);
  const checked = reconcileStyleDraft(library, opened, draft);
  if (checked) return checked;
  if (!library.some(s => s.kind === opened.kind && s.value.id === opened.value.id))
    throw new Error(
      "This style was removed. Create a new style to save your changes."
    );
  throw new Error("The saved style changed. Open it again before saving.");
}

// Archive IDs and uploaded examples refer to this Library. Signed URLs,
// display names and measured durations can change without replacing a file.
export function styleCopySources(
  assets: Asset[],
  style: WorkspaceStyle,
  previous?: ReadonlyMap<string, string>
): Map<string, string> {
  const sources = new Map<string, string>();
  if (style.kind !== "editing") return sources;
  const value = style.value;
  const ids = editStyleSourceAssetIds(
    value.blueprint ? { ...value, referenceAssetId: undefined } : value
  );
  const videos = new Set(
    value.examples?.filter(e => e.source === "reference").map(e => e.assetId)
  );
  if (!value.blueprint && value.referenceAssetId) videos.add(value.referenceAssetId);
  const byId = new Map<string, Asset | null>();
  for (const asset of assets) {
    if (ids.has(asset.id))
      byId.set(asset.id, byId.has(asset.id) ? null : asset);
  }
  for (const id of ids) {
    const asset = byId.get(id);
    const available = asset && asset.status === "ready" &&
      (!videos.has(id) || asset.kind === "video");
    sources.set(id, previous?.get(id) ?? (available
      ? JSON.stringify([asset.kind, asset.size, asset.contentType, asset.createdAt])
      : ""));
  }
  return sources;
}

export function styleCopyAvailable(
  assets: Asset[],
  style: WorkspaceStyle,
  sources: ReadonlyMap<string, string>
) {
  const current = styleCopySources(assets, style);
  return current.size === sources.size &&
    [...current].every(([id, identity]) => identity && sources.get(id) === identity);
}

export function copyStyleDraft(
  workspace: WorkspaceDocument,
  draft: WorkspaceStyle,
  sources: ReadonlyMap<string, string>,
  id: string
): WorkspaceStyle {
  if (!styleCopyAvailable(workspace.assets, draft, sources))
    throw new Error("A source file is unavailable.");
  const copy = structuredClone(draft);
  copy.value.id = id;
  // A rendered MP4 belongs to the old Style and must not become a direct
  // reference on the new one. The native archive itself stays editable.
  if (copy.kind === "editing" && copy.value.blueprint)
    delete copy.value.referenceAssetId;
  return copy;
}

/** Updates only the matching library. Updating cannot resurrect a deleted style. */
export function saveWorkspaceStyle(
  workspace: WorkspaceDocument,
  draft: WorkspaceStyle,
  mode: "create" | "update"
): WorkspaceDocument {
  const value =
    draft.kind === "editing"
      ? normalizeEditStyleTemplate(draft.value, "form")
      : normalizeEditorSavedStyle(draft.value);
  if (!value) throw new Error("Use a style name of 1 to 60 characters.");
  if (draft.kind === "editing") {
    const styles = workspace.editStyleTemplates ?? [];
    const exists = styles.some(style => style.id === value.id);
    assertSaveMode(exists, mode, styles.length, EDIT_STYLE_TEMPLATE_LIMIT);
    return {
      ...workspace,
      editStyleTemplates: exists
        ? styles.map(style =>
            style.id === value.id ? (value as EditStyleTemplate) : style
          )
        : [...styles, value as EditStyleTemplate],
    };
  }
  const styles = workspace.editorStyles ?? [];
  const existing = styles.find(style => style.id === value.id);
  assertSaveMode(
    Boolean(existing),
    mode,
    styles.length,
    EDITOR_SAVED_STYLE_LIMIT
  );
  if (existing && existing.type !== (value as EditorSavedStyle).type)
    throw new Error("The saved style changed. Open it again before saving.");
  return {
    ...workspace,
    editorStyles: existing
      ? styles.map(style =>
          style.id === value.id ? (value as EditorSavedStyle) : style
        )
      : [...styles, value as EditorSavedStyle],
  };
}

function assertSaveMode(
  exists: boolean,
  mode: "create" | "update",
  count: number,
  limit: number
) {
  if (mode === "update" && !exists)
    throw new Error(
      "This style was removed. Create a new style to save your changes."
    );
  if (mode === "create" && exists)
    throw new Error("This saved style ID already exists.");
  if (!exists && count >= limit)
    throw new Error("Delete a saved style to make room for another.");
}

export function removeWorkspaceStyle(
  workspace: WorkspaceDocument,
  style: WorkspaceStyle
): WorkspaceDocument {
  return style.kind === "editing"
    ? {
        ...workspace,
        editStyleTemplates: workspace.editStyleTemplates?.filter(
          item => item.id !== style.value.id
        ),
      }
    : {
        ...workspace,
        editorStyles: workspace.editorStyles?.filter(
          item => item.id !== style.value.id
        ),
      };
}

export function selectProjectEditingStyle(
  workspace: WorkspaceDocument,
  styleId: string,
  projectId: string
): WorkspaceDocument {
  const template = normalizeEditStyleTemplates(
    workspace.editStyleTemplates
  ).find(style => style.id === styleId);
  if (
    !template ||
    !workspace.projects.some(project => project.id === projectId)
  )
    throw new Error("The style or project changed. Choose it again.");
  return {
    ...workspace,
    projects: workspace.projects.map(project =>
      project.id === projectId
        ? {
            ...project,
            editStyleTemplate: structuredClone(template),
            referenceStyleBrief: undefined,
          }
        : project
    ),
  };
}
