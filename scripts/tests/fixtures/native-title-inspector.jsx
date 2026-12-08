import { createRoot } from "react-dom/client";
import { flushSync } from "react-dom";
import { ClipInspector } from "../../../src/components/studio/ClipInspector";
import { GraphicComposer } from "../../../src/components/studio/GraphicComposer";
import { saveInspectorGraphic } from "../../../src/lib/save-inspector-graphic";
import { GRAPHIC_PRESETS } from "../../../contracts/editor-presets";

const root = createRoot(document.querySelector("#root"));
const six = GRAPHIC_PRESETS.find(p => p.graphic.native?.id === "motion-fbec20bd16cb").graphic;
const graphic = { ...six, text: "Sam Noor", secondaryText: "" };
const clips = {};
const jobs = [];
const writes = [];
const conflicts = [];
const scope = "workshop";
const ignore = () => {};
for (const id of ["sam", "lee"]) {
  clips[id] = { id, label: id, track: "overlay", graphic, locked: false, start: 0,
    duration: 4, inPoint: 0, outPoint: 4, color: "#FFFFFF" };
}
window.inspector = {
  clips, jobs, writes, conflicts,
  open(id) {
    const original = clips[id];
    flushSync(() => root.render(
      <ClipInspector draft={original} graphicSaveScope={scope} duration={16}
        aspectRatio="16:9" time={0} setDraft={ignore} onSeek={ignore}
        onGraphic={async next => {
          try {
            const saved = saveInspectorGraphic(Object.values(clips), original, next);
            for (const clip of saved) clips[clip.id] = clip;
            writes.push([id, next.secondaryText]);
          } catch (error) {
            conflicts.push(error.message);
            throw error;
          }
        }} />
    ));
  },
  preset() {
    flushSync(() => root.render(<GraphicComposer draft={graphic} duration={4}
      aspectRatio="16:9" onSave={async next => writes.push(["added", next.text])} />));
  },
  close() { flushSync(() => root.render(null)); },
};
