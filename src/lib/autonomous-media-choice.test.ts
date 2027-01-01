import { describe, expect, it } from "vitest";
import type { EditOperation } from "@contracts/workspace";
import {
  coverageAfterMediaChoice,
  priceSupportingShots,
  supportingShotSelection,
  supportingShotTotals,
} from "./autonomous-credit-estimate";

function shot(
  id: string,
  mediaKind: "image" | "video",
  optional: boolean,
  assetId?: string
) {
  return {
    id,
    type: "broll",
    label: id + " view",
    start: 0,
    end: 3,
    reason: "A new angle",
    confidence: 0.9,
    intensity: "light",
    status: "proposed",
    targetClipIds: [],
    parameters: { mediaKind, prompt: "Show the hinge", optional, assetId },
  } satisfies EditOperation;
}
const items = [
  shot("owned", "video", true, "existing"),
  shot("still", "image", false),
  shot("angle-a", "video", true),
  shot("angle-b", "video", true),
];
const offer = priceSupportingShots(items, true);
const selection = (ids: string[], cost: number, changes = items) =>
  supportingShotSelection(changes, offer, new Set(ids), cost, true);

describe("pay only for selected new media", () => {
  it("counts required media once and preserves the exact optional choices", () => {
    expect(offer.map(item => item.id)).toEqual(["still", "angle-a", "angle-b"]);
    expect(supportingShotTotals(offer)).toEqual({
      minimum: 5,
      maximum: 345,
      images: 1,
      videos: 2,
    });
    expect(selection(["still"], 5)).toEqual(new Set(["angle-a", "angle-b"]));
    expect(selection(["still", "angle-b"], 175)).toEqual(new Set(["angle-a"]));
    expect(selection(["still", "angle-a", "angle-b"], 345)).toEqual(new Set());
  });
  it("permits zero when all new media is optional", () => {
    const optional = items.slice(2);
    expect(
      supportingShotSelection(
        optional,
        priceSupportingShots(optional, true),
        new Set(),
        0,
        true
      )
    ).toEqual(new Set(["angle-a", "angle-b"]));
  });
  it.each([
    { why: "forgot the mandatory shot", ids: ["angle-a"], cost: 170 },
    { why: "the tariff no longer matches", ids: ["still"], cost: 6 },
    {
      why: "more than the selected amount",
      ids: ["still", "angle-b"],
      cost: 345,
    },
    { why: "references the owned video", ids: ["still", "owned"], cost: 5 },
    { why: "unknown selection", ids: ["still", "other"], cost: 175 },
    { why: "nothing selected but a shot required", ids: [], cost: 0 },
  ])("rejects a choice if $why", ({ ids, cost }) => {
    expect(() => selection(ids, cost)).toThrow(/edit changed/);
  });
  it("rejects a paid prompt substitution even at the same price", () => {
    const changed = structuredClone(items);
    changed[1].parameters!.prompt = "Show a different image";
    expect(() => selection(["still"], 5, changed)).toThrow(/edit changed/);
    expect(() =>
      selection(["still"], 5, [
        ...items,
        shot("angle-b", "image", true, "other"),
      ])
    ).toThrow();
    expect(() =>
      supportingShotSelection(items, offer, new Set(["still"]), 5, false)
    ).toThrow();
  });
});

const review = (operationIds: string[]) => ({
  version: 1,
  status: "accounted",
  scenes: [
    {
      sceneId: "scene:0",
      start: 0,
      end: 3,
      purpose: "Show the hinge",
      reason: "The two new videos show the hinge.",
      decision: "improve",
      operationIds,
      observationIndexes: [0],
      speechIds: [],
      issues: [],
    },
  ],
});
const skipped = new Set(["angle-a", "angle-b"]);
function choose(value: unknown) {
  return coverageAfterMediaChoice(
    value,
    items,
    skipped,
    "Optional shots skipped"
  );
}
describe("distinguish a deliberate omission from an execution failure", () => {
  it("does not imply a declined shot appeared or mutate the proposal", () => {
    const full = review(["still", "angle-a", "angle-b"]);
    const selected = choose(full);
    expect(selected?.scenes[0]).toMatchObject({
      operationIds: ["still"],
      decision: "improve",
      reason: "still view",
    });
    expect(full.scenes[0].operationIds).toHaveLength(3);
    const none = choose(review(["angle-a", "angle-b"]));
    expect(none?.scenes[0]).toMatchObject({
      operationIds: [],
      decision: "preserve",
      reason: "Optional shots skipped",
    });
  });
  it("never drops missing or required operations", () => {
    const prior = review(["still", "missing", "angle-b", "owned"]);
    const selected = coverageAfterMediaChoice(
      prior,
      items,
      new Set([...skipped, "still", "owned", "missing"]),
      "skipped"
    );
    expect(selected?.scenes[0].operationIds).toEqual([
      "still",
      "missing",
      "owned",
    ]);
    expect(choose({ ...prior, status: "partial" })?.status).toBe("partial");
    const previous = {
      ...prior,
      scenes: [
        {
          ...prior.scenes[0],
          operationIds: ["angle-a"],
          issues: ["missing-evidence"],
        },
      ],
    };
    expect(choose(previous)?.scenes[0]).toMatchObject({
      decision: "improve",
      issues: ["missing-evidence"],
    });
  });
});
