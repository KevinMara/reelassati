import fs from "node:fs";
import { execFileSync } from "node:child_process";
import path from "node:path";
import { createHash } from "node:crypto";
import { gzipSync } from "node:zlib";
import { createRequire } from "node:module";
import {
  adaptAdobeProject,
  adobeMainComposition,
} from "./lib/native-adobe-adapter.mjs";

const [corpus, binding] = process.argv.slice(2);
if (!corpus || !binding)
  throw Error("Supply the extracted Adobe corpus and compositor binding.");
const { NativeCompositor } = createRequire(import.meta.url)(
  path.resolve(binding)
);
const records = JSON.parse(
  fs.readFileSync(path.join(corpus, "current-import-reports.json"))
);
const face = JSON.parse(
  fs.readFileSync("public/fonts/editor-fonts.json")
).faces.find(f => f.postscript === "Montserrat-Black");
const catalogPath = "contracts/native-graphics-data.json";
const catalog = JSON.parse(fs.readFileSync(catalogPath));
const hash = data => createHash("sha256").update(data).digest("hex");
const profiles = [
  {
    source: "7458fe9d1a966ee74b64d3d0fe1bde0691613e19eb7845d8344fc34937ecedaf",
    name: "Stacked portrait credit",
    copy: ["FIRST", "LAST"],
    labels: ["First name", "Last name"],
    layout:
      "A framed portrait above two bold name lines. The surname sits on a contrast strip.",
  },
  {
    source: "76f09405a7cda86f51bd1c33be71ab56a800c47bd14c532675fdcbeb3afada57",
    name: "Portrait and role credit",
    copy: ["SPEAKER ROLE", "FIRST", "LAST"],
    labels: ["Role", "First name", "Last name"],
    layout:
      "A framed portrait with two name lines and a separate smaller role.",
  },
];
function properties(node) {
  return [node, ...(node.children ?? []).flatMap(properties)];
}
for (const profile of profiles) {
  const row = records.find(entry => entry.sha256 === profile.source);
  if (
    !row ||
    row.report.losses.some(loss => loss.category !== "markers") ||
    row.report.missingFootage.length !== 1 ||
    row.report.missingFonts.join() !== "MontserratRoman-Black"
  )
    throw Error("The portrait source dependencies changed.");
  const original = fs.readFileSync(path.resolve(corpus, "..", row.url));
  if (hash(original) !== row.sha256)
    throw Error("Portrait source hash mismatch.");
  const definition = JSON.parse(
    fs.readFileSync(path.resolve(corpus, "..", row.definition))
  );
  if (
    definition.clientControls.filter(control => control.type === 14).length !==
    1
  )
    throw Error("Expected an authored replaceable media slot.");
  const engine = new NativeCompositor();
  try {
    engine.add_font(fs.readFileSync("public" + face.url));
    engine.load_aep(original, true);
    engine.apply_font_alias("MontserratRoman-Black", face.postscript);
    const { project } = adaptAdobeProject(JSON.parse(engine.project_json()));
    const items = Object.values(project.items);
    const comp = items.find(
      item => item.name === "Placeholder Photo" && item.kind.type === "Comp"
    );
    const footage = items.filter(item => item.kind.type === "Footage");
    if (
      footage.length !== 1 ||
      comp?.kind.layers.length !== 1 ||
      comp.kind.layers[0].source.item !== footage[0].id
    )
      throw Error("Unexpected portrait source graph.");
    const { width, height } = comp.kind;
    const media = footage[0].kind;
    const anchor = properties(comp.kind.layers[0].props).find(
      p => p.match === "anchor"
    );
    if (
      anchor.keys?.length ||
      anchor.value.v.join() !== [media.width / 2, media.height / 2, 0].join()
    )
      throw Error("Unexpected media framing.");
    anchor.value.v = [width / 2, height / 2, 0];
    Object.assign(media, { path: "portrait", width, height, missing: false });
    const main = adobeMainComposition(project, definition);
    const controls = [];
    for (const item of items.filter(it => it.kind.type === "Comp")) {
      for (const layer of item.kind.layers) {
        for (const prop of properties(layer.props).filter(
          p => p.value?.t === "Text"
        )) {
          const slot = controls.length;
          if (prop.expr?.enabled || prop.keys?.length || !profile.copy[slot])
            throw Error("Unexpected text source.");
          const value = prop.value.v;
          controls.push({
            key: "text-" + (slot + 1),
            type: "text",
            comp: item.id,
            layer: layer.id,
            property: prop.uid,
            textSlot: slot,
            label: profile.labels[slot],
            displayLabel: profile.labels[slot],
            default: profile.copy[slot],
            font: value.font,
            fontSize: value.size,
          });
          value.text = profile.copy[slot];
        }
      }
    }
    if (controls.length !== profile.copy.length)
      throw Error("A text slot is missing.");
    const controller = main.kind.layers.find(
      layer => layer.name === "Color Control"
    );
    for (const group of properties(controller.props).filter(
      p => p.match === "ec.control.color"
    )) {
      const paint = group.children.find(p => p.value?.t === "Color");
      if (!paint) throw Error("Missing source color control.");
      const textSlot = /^Text (\d)$/.exec(group.name);
      const label = textSlot
        ? profile.labels[Number(textSlot[1]) - 1] + " color"
        : group.name + " color";
      controls.push({
        key: "color-" + paint.uid,
        type: "color",
        comp: main.id,
        layer: controller.id,
        property: paint.uid,
        label,
        displayLabel: label,
        ...(group.name === "Text 1"
          ? { colorSlot: 0 }
          : group.name === "Text 2"
            ? { colorSlot: 1 }
            : {}),
        default:
          "#" +
          paint.value.v
            .slice(0, 3)
            .map(c =>
              Math.round(c * 255)
                .toString(16)
                .padStart(2, "0")
            )
            .join("")
            .toUpperCase(),
      });
    }
    const markers = main.kind.markers.sort((a, b) => a.time - b.time);
    if (markers.length !== 2 || markers[0].time !== 0)
      throw Error("Changed entrance and exit regions.");
    const seconds = ticks => ticks / 254016000000;
    const entranceEnd = seconds(markers[0].duration),
      exitStart = seconds(markers[1].time);
    // The AEP composition contains a transparent tail after the authored outro.
    const duration = seconds(markers[1].time + markers[1].duration);
    engine.load_project(JSON.stringify(project));
    const portrait = new Uint8Array(width * height * 4);
    for (let y = 0; y < height; y++)
      for (let x = 0; x < width; x++) {
        const u = x / width,
          v = y / height,
          silhouette =
            (u - 0.5) ** 2 + (v - 0.37) ** 2 < 0.025 ||
            ((u - 0.5) / 0.38) ** 2 + ((v - 1) / 0.42) ** 2 < 1;
        portrait.set(
          silhouette ? [202, 211, 230, 255] : [56, 69, 99, 255],
          (y * width + x) * 4
        );
      }
    engine.put_picture("portrait", width, height, portrait);
    const w = 480,
      h = 270,
      time = (entranceEnd + exitStart) / 2;
    const pixels = engine.render(main.id, time, 1 / 8);
    let x = w,
      y = h,
      right = 0,
      bottom = 0;
    for (let i = 0; i < w * h; i++)
      if (pixels[i * 4 + 3] > 20) {
        x = Math.min(x, i % w);
        y = Math.min(y, Math.floor(i / w));
        right = Math.max(right, (i % w) + 1);
        bottom = Math.max(bottom, Math.floor(i / w) + 1);
      }
    if (right <= x || bottom <= y) throw Error("Empty portrait title.");
    const scene = Buffer.from(JSON.stringify({ project, main: main.id }));
    const id = "motion-" + row.sha256.slice(0, 12),
      url = "/native-graphics/" + id + ".bin";
    fs.writeFileSync("public" + url, gzipSync(scene));
    const png = spawnThumbnail(pixels, w, h);
    fs.writeFileSync("public/native-graphics/" + id + ".png", png);
    const entry = {
      id,
      name: profile.name,
      description: profile.layout,
      category: "title",
      presentation: "lower-third",
      design: {
        layout: profile.layout,
        motion:
          "The photo and name reveal in stages and leave in the authored outro.",
        bestFor:
          "Introduce a named speaker when their actual portrait is available in the Library.",
        avoid:
          "Someone else's portrait, small caption space or shots where the face would be obscured.",
      },
      sourceSha256: row.sha256,
      url,
      sha256: hash(scene),
      duration,
      entranceEnd,
      exitStart,
      portrait: { width, height },
      compWidth: main.kind.width,
      compHeight: main.kind.height,
      bounds: {
        x: x / w,
        y: y / h,
        width: (right - x) / w,
        height: (bottom - y) / h,
      },
      fonts: [{ url: face.url, sha256: face.sha256 }],
      controls,
    };
    const prev = catalog.findIndex(t => t.id === id);
    if (prev < 0) catalog.push(entry);
    else catalog[prev] = entry;
    console.log(
      entry.name,
      controls.map(c => c.label),
      duration
    );
  } finally {
    engine.free();
  }
}
fs.writeFileSync(catalogPath, JSON.stringify(catalog, null, 2) + "\n");
function spawnThumbnail(pixels, width, height) {
  return execFileSync(
    "ffmpeg",
    [
      "-v",
      "error",
      "-f",
      "rawvideo",
      "-pixel_format",
      "rgba",
      "-video_size",
      width + "x" + height,
      "-i",
      "pipe:0",
      "-vf",
      "scale=240:135:flags=lanczos",
      "-frames:v",
      "1",
      "-c:v",
      "png",
      "-f",
      "image2pipe",
      "pipe:1",
    ],
    { input: pixels }
  );
}
