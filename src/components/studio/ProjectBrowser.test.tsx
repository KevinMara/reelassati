import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { ProjectBrowser } from "./ProjectBrowser";

const fixture = vi.hoisted(() => ({
  clipReads: 0,
  projects: Array.from({ length: 164 }, (_, i) => ({
    id: String(i),
    title: "Test " + i,
    updatedAt: "2026-01-01",
    duration: 10,
    folderId: i === 163 ? "old" : undefined,
    clips: [
      {
        get hidden() {
          fixture.clipReads++;
          return false;
        },
        start: 0, track: "video"
      }
    ]
  })),
  projectFolders: [] as { id: string; name: string }[],
  assets: []
}));
vi.mock("@/providers/workspace", () => ({
  useWorkspace: () => ({ workspace: fixture }),
  WORKSPACE_SAVES_CHANNEL: "test"
}));
vi.mock("@/lib/i18n/ui", () => ({
  getUiLocale: () => "it",
  useUiText: () => (key: string) => key
}));
vi.mock("./ClippingDialog", () => ({ ClippingDialog: () => null }));

function board() {
  return renderToStaticMarkup(
    <ProjectBrowser busy={false} onCreate={vi.fn()} onOpen={vi.fn()}
      onCreateSequence={vi.fn()} onOpenShort={vi.fn()} onDuplicate={vi.fn()} />
  );
}
describe("saved project board", () => {
  it("keeps all project actions, skips offscreen clip reads and omits no-choice menus", () => {
    fixture.clipReads = 0;
    fixture.projectFolders = [];
    const html = board();
    expect(html.match(/<article\b/g)).toHaveLength(164);
    expect(html.match(/aria-label="Duplicate project/g)).toHaveLength(164);
    expect(html.match(/aria-label="Move /g)).toHaveLength(1);
    expect(html).not.toMatch(/<(audio|video)\b/);
    expect(fixture.clipReads).toBe(0);
  });
  it("offers a folder menu on every card when folders exist", () => {
    fixture.projectFolders = [{ id: "folder", name: "Test folder" }];
    expect(board().match(/aria-label="Move /g)).toHaveLength(164);
  });
});
