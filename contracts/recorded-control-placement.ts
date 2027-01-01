import type { SourceVisualEvidence } from "./source-visual-evidence";
import type { EditOperation } from "./workspace";

type Region = SourceVisualEvidence["regions"][number];
type Rect = Region["rect"];
const surrounds = (a: Rect, b: Rect) =>
  a.x <= b.x &&
  a.y <= b.y &&
  a.x + a.width >= b.x + b.width &&
  a.y + a.height >= b.y + b.height;

// The screen is still fully visible. Copy one unambiguous control only
// into the spare band opposite captions. Keep its original left/right
// relation instead of forcing an edge detail all the way to the center.
export function recordedControlPlacement(
  view: SourceVisualEvidence,
  label: Region,
  focus: EditOperation,
  from: number,
  to: number,
  sourceWidth: number,
  fittedHeight: number,
  topCaptions: boolean
) {
  const shape = focus.parameters?.graphic;
  const normalize = (s: string) => s.normalize("NFKC").trim().toLowerCase();
  const during = (r: { start: number; end: number }) =>
    r.start < to && r.end > from;
  const covers = (r: { start: number; end: number }) =>
    r.start <= from && r.end >= to;
  const words = view.observedText.filter(
    t => t.regionId === label.id && during(t)
  );
  if (
    !shape?.width ||
    !shape.height ||
    words.length !== 1 ||
    !covers(words[0]) ||
    words[0].confidence < 0.9 ||
    normalize(focus.label) !== normalize(words[0].text) ||
    view.observedText.some(t => during(t) && !t.regionId)
  )
    return;
  // Resolve a single measured control surrounding the label, distinct
  // from a wider panel. Do not isolate just a guessed text rectangle.
  const controls = view.regions.filter(
    r =>
      r.kind === "demonstration" &&
      during(r) &&
      r.rect.width <= 0.3 &&
      r.rect.height <= 0.14 &&
      surrounds(r.rect, label.rect)
  );
  const box = controls[0];
  if (controls.length !== 1 || box.confidence < 0.9 || !covers(box)) return;
  const r = box.rect;
  const panels = view.regions.filter(
    other =>
      other.kind === "demonstration" &&
      other.rect.width >= 0.5 &&
      other.rect.height >= 0.5 &&
      surrounds(other.rect, r) &&
      during(other)
  );
  if (panels.length !== 1 || panels[0].confidence < 0.8 || !covers(panels[0]))
    return;
  if (
    Math.abs(shape.x / 100 - (r.x + r.width / 2)) > 0.01 ||
    Math.abs(shape.y / 100 - (r.y + r.height / 2)) > 0.01 ||
    Math.abs(shape.width / 100 - r.width) > 0.025 ||
    Math.abs(shape.height / 100 - r.height) > 0.025 ||
    r.width > 4 * label.rect.width ||
    r.height > 4 * label.rect.height
  )
    return;
  const left = r.x - 0.01,
    right = r.x + r.width + 0.01;
  const top = r.y - 0.01,
    bottom = r.y + r.height + 0.01;
  if (left < 0 || top < 0 || right > 1 || bottom > 1) return;
  const crop = { x: left, y: top, width: right - left, height: bottom - top };
  if (
    view.regions.some(other => {
      if (
        other === label ||
        other === box ||
        other === panels[0] ||
        !during(other)
      )
        return false;
      const a = other.rect;
      return (
        a.x < right &&
        a.x + a.width > left &&
        a.y < bottom &&
        a.y + a.height > top
      );
    })
  )
    return;

  // Allow 10% at the outside and 2% between the inset and main picture.
  // Bound by the original resolution at 360 px and by the actual gap.
  const edge = (1 - fittedHeight) / 2 - 0.02;
  const scale = Math.min(
    3,
    sourceWidth / 360,
    0.8 / crop.width,
    (edge - 0.1) / (crop.height * fittedHeight)
  );
  if (!Number.isFinite(scale) || scale < 2) return;
  const cx = (left + right) / 2,
    cy = (top + bottom) / 2;
  const side = 0.06 + (crop.width * scale) / 2;
  const centerX = Math.max(side, Math.min(1 - side, cx));
  const centerY = (0.1 + edge) / 2;
  const x = centerX - 0.5 - (cx - 0.5) * scale;
  const y =
    (topCaptions ? 1 - centerY : centerY) -
    0.5 -
    (cy - 0.5) * fittedHeight * scale;
  if (Math.abs(x) > 0.99 || Math.abs(y) > 0.99) return;
  return { left, right, top, bottom, scale, x, y };
}
