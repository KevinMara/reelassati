import { describe, expect, it } from "vitest";
import { createHash } from "node:crypto";
import { catalogIntent, filmGateRefills } from "./catalog-retrieval";
import { catalogVisualEvidence } from "./catalog-visual-evidence";
import type { CatalogEnvironment } from "./shared-media-catalog";
import type { SharedMediaCatalogItem } from "../contracts/shared-media-catalog";

const png = Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10]);
const hash = createHash("sha256").update(png).digest("hex");
const item = {
  id: "stock-" + hash.slice(0, 24),
  kind: "video",
  name: "Untrusted name",
  width: 1080,
  height: 1920,
  duration: 1,
  media: { sha256: hash },
  poster: {
    file: `media/${hash}.png`,
    sha256: hash,
    bytes: png.length,
    contentType: "image/png",
  },
} as SharedMediaCatalogItem;
const environment = (data?: Uint8Array) =>
  ({
    BUCKET: {
      get: async (key: string) =>
        data && key.startsWith("shared-catalog/")
          ? { size: data.length, body: new Response(data.slice()).body }
          : null,
    },
  }) as unknown as CatalogEnvironment;
describe("actual catalog visual evidence", () => {
  it("sends verified bytes as image content linked to the exact asset and limits claims about motion", async () => {
    const result = await catalogVisualEvidence(
      environment(png),
      [item],
      new AbortController().signal
    );
    expect(result.items).toEqual([item]);
    expect(result.parts).toEqual([
      { type: "text", text: expect.stringContaining(`shared:${item.id}`) },
      {
        type: "image_url",
        image_url: {
          url: `data:image/png;base64,${Buffer.from(png).toString("base64")}`,
        },
      },
    ]);
    expect((result.parts[0] as { text: string }).text).toContain(
      "not full motion evidence"
    );
  });
  it.each([
    undefined,
    Uint8Array.from([0, 80, 78, 71, 13, 10, 26, 10]),
    Uint8Array.from([1]),
  ])(
    "does not permit filename-only visual selection when preview bytes are absent or corrupt",
    async bytes => {
      const audio = {
        ...item,
        id: "sound",
        kind: "audio",
      } as SharedMediaCatalogItem;
      const result = await catalogVisualEvidence(
        environment(bytes),
        [item, audio],
        new AbortController().signal
      );
      expect(result.items).toEqual([]);
      expect(result.parts).toEqual([]);
    }
  );
  it("only replaces requested film gates with verified gates of the requested geometry", async () => {
    const video = (id: string, name: string, available = true) => ({
      ...item,
      id,
      name,
      tags: [],
      poster: available ? item.poster : undefined,
    });
    const left = video("left", "Left film gate", false);
    const ordinary = video("regular", "Moving light", false);
    const wrong = video("wrong", "Light wipe");
    const inset = video("inset", "Inset film gate");
    const right = video("right", "Right film gate");
    const damaged = video("bad", "Left film gate B", false);
    const fit = video("fit", "Left film gate C");
    const run = async (
      prompt: string,
      candidates: SharedMediaCatalogItem[],
      reserve: SharedMediaCatalogItem[],
      pinned = false
    ) => {
      const intent = catalogIntent(prompt);
      const pool = {
        candidates,
        reserve,
        color: intent.color,
        pinned: new Set(pinned ? [left.id] : []),
        replacementFamilies: filmGateRefills(intent, [
          ...candidates,
          ...reserve,
        ]),
      };
      return catalogVisualEvidence(
        environment(png),
        pool,
        new AbortController().signal
      );
    };
    const specific = "Pellicola con perforazione a sinistra";
    const mixed = await run(
      specific,
      [left, ordinary],
      [wrong, inset, right, damaged, fit]
    );
    expect(mixed.retrieval.replacements).toEqual([
      { rejected: ordinary.id, selected: wrong.id },
      { rejected: left.id, selected: fit.id },
    ]);
    expect(mixed.retrieval.considered).toEqual([
      "left",
      "regular",
      "wrong",
      "bad",
      "fit",
    ]);
    const held = await run(
      "Film gate on the left",
      [left],
      [wrong, inset, right]
    );
    expect(held.retrieval.replacements).toEqual([]);
    expect(held.items).toEqual([]);
    expect(held.retrieval.considered).toEqual(["left"]);
    const open = await run("Film gate", [left], [wrong, inset]);
    expect(open.items).toEqual([inset]);
    const exact = await run(left.name, [left], [fit], true);
    expect(exact.items).toEqual([]);
    for (const prompt of [
      "",
      "Avoid a film gate",
      "Open the gate",
      "Aperture on the left",
    ]) {
      expect((await run(prompt, [left], [wrong])).items).toEqual([wrong]);
    }
  });
  it("honors cancellation before reading catalog objects", async () => {
    const signal = AbortSignal.abort();
    await expect(
      catalogVisualEvidence(environment(png), [item], signal)
    ).rejects.toThrow();
  });
});
