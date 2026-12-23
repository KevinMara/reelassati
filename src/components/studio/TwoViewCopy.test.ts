import { readFileSync } from "node:fs";
import { compileFunction } from "node:vm";
import { transformSync } from "esbuild";
import { expect, it, vi } from "vitest";
import { createClippingProject } from "@/lib/clipping-project";
import * as layout from "@/lib/two-view-copy";

// Run the component handlers without a media device, a portal or a real save.
const init = compileFunction(transformSync(
  readFileSync(new URL("./TwoViewCopy.tsx", import.meta.url), "utf8"),
  { loader: "tsx", jsx: "automatic", format: "cjs", target: "es2022" }
).code, ["module", "require"]);
type Node = {
  type: string;
  props: {
    children?: unknown;
    disabled?: boolean;
    onOpenChange?(open: boolean): void;
    onClick?(): void;
    onChange?(e: { target: { value: string } }): void;
    onErrorCapture?(): void;
    onLoadedMetadataCapture?(event: { target: unknown }): void;
    time?: number;
    project?: ReturnType<typeof createClippingProject>;
  };
};
const elements = (n: Node): Node[] => [
  n, ...[n.props.children].flat(2).flatMap(c =>
    c && typeof c === "object" && "props" in c ? elements(c as Node) : [])
];
it("requires a fresh order choice and previews without copying", () => {
  let slot = 0;
  const state: unknown[] = [];
  const jsx = (type: string, props: Node["props"]) => ({ type, props });
  const deps: Record<string, unknown> = {
    react: { useState(value: unknown) {
      const index = slot++;
      if (!(index in state)) state[index] = value;
      return [state[index], (next: unknown) => { state[index] = next; }];
    } },
    "react/jsx-runtime": { jsx, jsxs: jsx },
    "@/components/ui/dialog": { Dialog: "dialog" },
    "@/lib/i18n/ui": { useUiText: () => (s: string) => s },
    "@/lib/two-view-copy": layout,
    "./TimelinePreview": { TimelinePreview: "preview" },
  };
  const mod = { exports: {} as { TwoViewCopy(props: object): Node } };
  init(mod, (id: string) => deps[id]);
  const asset = {
    id: "v", name: "Wide", kind: "video" as const, size: 10000, url: "/video",
    status: "ready" as const, width: 1920, height: 1080, duration: 10,
    contentType: "video/mp4", createdAt: "2026-03-01",
  };
  const project = createClippingProject({ asset, start: 0, end: 9, title: "Test" });
  const onCopy = vi.fn();
  const render = (disabled = false) => {
    slot = 0;
    return elements(mod.exports.TwoViewCopy({ project, asset, disabled, onCopy }));
  };
  const button = (text: string, disabled = false) =>
    render(disabled).find(n => n.props.children === text)!.props;
  expect(render().some(n => n.type === "preview")).toBe(false);
  render()[0].props.onOpenChange!(true);
  expect(button("Duplicate project").disabled).toBe(true);
  button("Left half on top").onClick!();
  render().find(n => n.type === "input")!.props.onChange!({ target: { value: "5" } });
  const preview = render().find(n => n.type === "preview")!.props;
  expect(preview.time).toBe(5);
  expect(preview.project!.clips[0].visual!.polygon[0].x).toBe(0);
  expect(project.clips).toHaveLength(1);
  project.updatedAt = "changed";
  expect(button("Duplicate project").disabled).toBe(true);
  button("Right half on top").onClick!();
  expect(button("Duplicate project", true).disabled).toBe(true);
  expect(button("Duplicate project").disabled).toBe(true);
  button("Duplicate project").onClick!();
  expect(onCopy).not.toHaveBeenCalled();
  class Video {
    videoWidth = 0;
    videoHeight = 0;
    duration = 0;
  }
  vi.stubGlobal("HTMLVideoElement", Video);
  try {
    render().find(n => n.props.onLoadedMetadataCapture)!.props.onLoadedMetadataCapture!({
      target: Object.assign(new Video(), { videoWidth: 1920, videoHeight: 1080, duration: 10 }),
    });
    expect(button("Duplicate project").disabled).toBe(false);
    expect(button("Duplicate project", true).disabled).toBe(true);
    button("Duplicate project").onClick!();
    for (const [width, height, duration, blocked] of [
      [1920, 1080, 10, false], [1280, 720, 10, false], [1440, 1080, 10, true], [1920, 1080, 8, true],
    ] as const) {
      render()[0].props.onOpenChange!(true);
      button("Left half on top").onClick!();
      expect(button("Duplicate project").disabled).toBe(true);
      render().find(n => n.props.onLoadedMetadataCapture)!.props.onLoadedMetadataCapture!({
        target: Object.assign(new Video(), { videoWidth: width, videoHeight: height, duration }),
      });
      expect(button("Duplicate project").disabled).toBe(blocked);
    }
  } finally {
    vi.unstubAllGlobals();
  }
  render()[0].props.onOpenChange!(true);
  button("Left half on top").onClick!();
  render().find(n => n.props.onErrorCapture)!.props.onErrorCapture!();
  expect(button("Duplicate project").disabled).toBe(true);
  button("Duplicate project").onClick!();
  expect(onCopy).toHaveBeenCalledExactlyOnceWith(project.id, {
    side: "right", expected: layout.twoViewKey(project, asset), label: "Right half on top",
  });
});
