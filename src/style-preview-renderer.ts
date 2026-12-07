import type { Asset, EditProject } from "@contracts/workspace";
import { renderVideo } from "./lib/render-video";

type StyleRender = {
  callback: string;
  ticket: string;
  project: EditProject;
  assets: Asset[];
};

declare global {
  interface Window {
    renderSavedStyle(input: StyleRender): Promise<void>;
  }
}

window.renderSavedStyle = async ({ callback, ticket, project, assets }) => {
  const signal = AbortSignal.timeout(260_000);
  const headers = { Authorization: `Bearer ${ticket}` };
  const result = await renderVideo(project, assets, {
    resolution: 720,
    frameRate: project.frameRate ?? 30,
    format: "mp4",
    signal,
    onProgress: () => {},
    loadAsset: async (id, assetSignal) => {
      const source = await fetch(`${callback}/assets/${encodeURIComponent(id)}`, {
        headers,
        credentials: "omit",
        redirect: "error",
        signal: assetSignal,
      });
      if (!source.ok) throw new Error("A style source could not be loaded");
      return new Uint8Array(await source.arrayBuffer());
    },
  });
  const saved = await fetch(`${callback}/result`, {
    method: "PUT",
    headers: { ...headers, "Content-Type": "video/mp4" },
    body: result.file,
    credentials: "omit",
    redirect: "error",
    signal,
  });
  if (!saved.ok) throw new Error("The rendered style preview could not be saved");
};
