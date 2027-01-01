import { beforeAll, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { createInstance } from "i18next";
import { I18nextProvider } from "react-i18next";
import type { EditProject } from "@contracts/workspace";
import type { EditorChatMessage } from "@contracts/editor-chat";
import { normalizeEditorChatState } from "@contracts/editor-chat-state";
import { editorChatClipDetails } from "@/lib/editor-chat-target";
import { EditorChat } from "./EditorChat";

vi.mock("@/providers/workspace", () => ({
  useWorkspace: () => ({ workspace: { assets: [] } }),
}));
vi.mock("./useEditorChat", () => ({
  useEditorChat: (project: EditProject) => ({ state: project.editorChat }),
}));

const language = createInstance();
beforeAll(async () => {
  await language.init({
    lng: "en", fallbackLng: "en", keySeparator: false, nsSeparator: false,
    resources: { en: { ui: {} } }, interpolation: { escapeValue: false },
  });
});

const clips = Array.from({ length: 21 }, (_, i) => ({
  id: "internal-" + i, label: "Scene.mp4", start: i * 7, duration: 7,
  inPoint: 0, outPoint: 7, track: "video" as const, color: "blue", locked: false,
}));
const range = { start: 7, end: 7.04 };
function render(count: number, message?: EditorChatMessage, manual = false, overlapping = false) {
  const project = {
    id: "test", duration: 147, proposedChanges: [], revisions: [], clips: overlapping
      ? [clips[0], { ...clips[0], id: "lower", lane: 2, muted: true }]
      : clips.slice(0, count),
    editorChat: normalizeEditorChatState({
      messages: message ? [JSON.parse(JSON.stringify(message))] : [],
    }),
  } as unknown as EditProject;
  return renderToStaticMarkup(
    <I18nextProvider i18n={language}>
      <EditorChat project={project} playhead={0} selectedClipId={project.clips[0]?.id}
        selectedClipIds={project.clips.map(clip => clip.id)}
        seed={manual ? { id: 1, text: "Selected frame", range } : undefined}
        onSeek={vi.fn()} onAutoEdit={vi.fn()} />
    </I18nextProvider>
  );
}

describe("chat context and submitted instructions", () => {
  it("offers a media recovery only for an interrupted Build with a persisted handle", () => {
    const id = "aei1-" + "7".repeat(48) + "-" + "8".repeat(24);
    const message = (status: EditorChatMessage["status"], key = id): EditorChatMessage => ({
      role: "assistant", id: "interrupted", status, createdAt: "2026-01-01T00:00:00Z",
      text: "Edit paused", activity: { kind: "auto-edit", steps: [], supportingMediaRequests: [key] },
    });
    expect(render(1, message("stopped"))).toContain(">Retry<");
    for (const record of [message("running"), message("completed"), message("stopped", "wrong")])
      expect(render(1, record)).not.toContain(">Retry<");
  });
  it("keeps the first remove control separate from composer expansion and identifies both video lanes", () => {
    const html = render(2, undefined, false, true);
    for (const lane of [1, 2])
      expect(html).toContain(`Remove clip from chat context · Video ${lane} · Scene.mp4 · 0.0–7.0s`);
    const expand = html.match(/<button[^>]+aria-label="Expand composer"[^>]*>/)?.[0];
    expect(expand).toBeDefined();
    expect(expand).not.toContain("absolute");
  });
  it("distinguishes selected cuts with the same label and keeps an explicit range exclusive", () => {
    const html = render(2);
    expect(html.match(/Remove clip from chat context/g)).toHaveLength(2);
    expect(html).toContain("Scene.mp4 · 0.0–7.0s");
    expect(html).toContain("Scene.mp4 · 7.0–14.0s");
    const scoped = render(2, undefined, true);
    expect(scoped).toContain("7.0–7.04s");
    expect(scoped).not.toContain("Remove clip from chat context");
  });
  it("shows a way to narrow an oversized selection and permits a manual range", () => {
    expect(render(20)).not.toContain("Select up to 20 clips");
    expect(render(21)).toContain("Select up to 20 clips or choose a time range.");
    expect(render(21, undefined, true)).not.toContain("Select up to 20 clips");
  });
  it("shows the submitted cuts after deletion and hides unavailable legacy clip IDs", () => {
    const selectedClipIds = ["internal-0", "internal-1"];
    const message: EditorChatMessage = {
      id: "user", role: "user", text: "Use these clips", createdAt: "2026-10-25T10:00:00Z",
      request: {
        requestId: "selection-archive-1", projectId: "test", prompt: "Use these clips",
        selectedClipIds, mode: "ask", maxCredits: 5,
      },
    };
    const html = render(0, { ...message, inputDetails: editorChatClipDetails(clips, selectedClipIds) });
    expect(html).toContain("Scene.mp4 · 0.0–7.0s, Scene.mp4 · 7.0–14.0s");
    expect(html).not.toContain("Unavailable");
    const legacy = render(0, message);
    expect(legacy).toContain("Unavailable");
    expect(legacy).not.toContain("internal-");
    const sections = render(0, {
      ...message, request: { ...message.request!, selectedClipIds: [], ranges: [{ start: 0, end: 1.04 }, range] },
    });
    expect(sections).toContain("0.0–1.04s, 7.0–7.04s");
  });
});
