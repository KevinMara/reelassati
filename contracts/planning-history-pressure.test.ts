import { expect, it } from "vitest";
import { encodeEditRequest } from "./planning-footage";

function fixture(chars: number) {
  const cue = { id: "cue", start: 0, end: 2, text: "07" };
  const revisions = Array.from({ length: 24 }, (_, i) => ({
    id: String(i), label: "Edit", createdAt: "2026-12-01",
    transcript: [{ ...cue, text: "文".repeat(chars) }], clips: [],
  }));
  const project = {
    revisions, revisionIndex: 21, transcript: [cue], undoneAutoEditKeys: ["later"],
  };
  const sourceStills = ["opening", "insert", "opening", "opening", "return", "return", "return"]
    .map((clipId, i) => ({ clipId, sourceTime: i * 2, url: String(i).repeat(10000) }));
  return {
    project, sourceStills, command: "Keep both visits", selectedClipIds: ["opening", "return"],
    range: { start: 0, end: 14 }, measuredLabelChanges: [cue], contactPeaks: [0.2],
  };
}

it("keeps every timed picture and live field when undo snapshots crowd out the return", () => {
  const input = fixture(27000);
  const original = JSON.stringify(input);
  const wire = encodeEditRequest(input, "request");
  const { project: { revisions, ...current }, ...rest } = JSON.parse(wire);
  const { project: { revisions: history, ...live }, ...fields } = input;
  expect(new TextEncoder().encode(wire).length).toBeLessThanOrEqual(2_000_000);
  expect(rest.sourceStills.map((s: { clipId: string }) => s.clipId))
    .toEqual(input.sourceStills.map(s => s.clipId));
  expect(rest).toEqual({ ...fields, requestId: "request" });
  expect(current).toEqual(live);
  expect(revisions).toEqual(history.map(r => ({ ...r, transcript: [] })));
  expect(JSON.stringify(input) === original).toBe(true);
});

it("can send an otherwise oversized base with no stills without erasing its edit history flag", () => {
  const input = { ...fixture(28000), sourceStills: [] };
  const wire = encodeEditRequest(input, "id");
  expect(new TextEncoder().encode(wire).length).toBeLessThanOrEqual(2_000_000);
  expect(JSON.parse(wire).project.revisions).toHaveLength(24);
  expect(input.project.revisions[0].transcript[0].text.length).toBe(28000);
});

it("leaves ordinary history intact and never repacks a partial set in a different order", () => {
  const small = fixture(2);
  expect(JSON.parse(encodeEditRequest(small, "id")).project).toEqual(small.project);
  const input = { ...small, command: "a".repeat(1_980_000) };
  const body = JSON.parse(encodeEditRequest(input, "id"));
  expect(body.project).toEqual(input.project);
  expect(body.sourceStills).toEqual(input.sourceStills.slice(0, 1));
});

it("preserves the full measured packet at 2 MB and the original greedy choice one byte over", () => {
  const input = fixture(5);
  const first = {
    ...input.sourceStills[0],
    plate: { before: 0.1, held: 0.2, tokenHash: "sample" },
  };
  const packet = { ...input, sourceStills: [first, ...input.sourceStills.slice(1)] };
  const revisions = input.project.revisions.map(r => ({ ...r, transcript: [] }));
  const initial = encodeEditRequest({ ...packet, project: { ...input.project, revisions } }, "id");
  const bytes = (s: string) => new TextEncoder().encode(s).length;
  const command = input.command + "x".repeat(2_000_000 - bytes(initial));
  const exact = encodeEditRequest({ ...packet, command }, "id");
  expect(bytes(exact)).toBe(2_000_000);
  expect(JSON.parse(exact).sourceStills).toEqual(input.sourceStills);
  expect(JSON.parse(exact).sampledPlate).toMatchObject(first.plate);
  expect(JSON.parse(exact).contactPeaks).toEqual(input.contactPeaks);
  const fallback = encodeEditRequest({ ...packet, command: command + "x" }, "id");
  expect(bytes(fallback)).toBeLessThanOrEqual(2_000_000);
  const over = JSON.parse(fallback);
  expect(over.project.revisions[0].transcript).toHaveLength(1);
  expect(over.sourceStills).toEqual(input.sourceStills.slice(0, -1));
});
