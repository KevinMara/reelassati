import { describe, expect, it } from "vitest";
import type { EditRevision, TranscriptSegment, WorkspaceDocument } from "@contracts/workspace";
import {
  acknowledgeAdjustments, editTranscriptDraft, finishAdjustment, matchesAdjustment,
  prepareTranscriptRevision, replaceAdjustment, sameCaptionContent, submitAdjustment, type Adjustment,
} from "./adjustment-drafts";
import { editorRunKey } from "@/lib/editor-run-lock";

const owner = "owner@example.test", brand = "studio", scope = editorRunKey(owner, brand, "p");
const original: TranscriptSegment[] = [{ id: "a", start: 0, end: 1, text: "one" }];
const edited: TranscriptSegment[] = [{ ...original[0], text: "two", captionSide: "left", start: 0.1, end: 1.2 }];
const revision: EditRevision = {
  id: "sent", createdAt: "now", label: "Transcript updated", clips: [], transcript: edited,
};
const saved = (versions: EditRevision[]) => ({
  profile: { email: owner }, projects: [{ id: "p", revisions: versions }],
}) as WorkspaceDocument;
const first = editTranscriptDraft([], scope, original, () => edited);
const sent = submitAdjustment(first, first[0], revision);

describe("manual transcript revisions", () => {
  it("keeps line edits independent from styles, projects and other brands", () => {
    const appearance: Adjustment = { scope, kind: "captions", base: {}, draft: { size: 12 } };
    const rows = replaceAdjustment(first, appearance);
    const others = editTranscriptDraft(rows, editorRunKey(owner, "other", "p"), original, () => []);
    const all = editTranscriptDraft(others, editorRunKey(owner, brand, "q"), original, () => []);
    expect(all).toHaveLength(4);
    expect(all[0]).toMatchObject({ kind: "lines", draft: edited });
    expect(editTranscriptDraft(all, scope, original, () => structuredClone(original))).toEqual(all.slice(1));
    expect(finishAdjustment(all, appearance)).toEqual([first[0], ...others.slice(2), all[3]]);
  });
  it("retains a newer edit, including reverting the previous change, across acknowledgement", () => {
    const newer = editTranscriptDraft(sent, scope, edited, lines =>
      lines.map(line => ({ ...line, text: "three" })));
    expect(acknowledgeAdjustments(newer, owner, brand, saved([revision]))).toBe(newer);
    expect(newer[0]).toMatchObject({ base: edited, draft: [{ ...edited[0], text: "three" }] });
    const reverted = editTranscriptDraft(sent, scope, edited, () => original);
    expect(acknowledgeAdjustments(reverted, owner, brand, saved([revision]))).toBe(reverted);
    expect(reverted[0]).toMatchObject({ base: edited, draft: original });
    expect(acknowledgeAdjustments(sent, owner, brand, saved([revision]))).toEqual([]);
  });
  it("requires the right saved revision, text, timing and side even on retry", () => {
    expect(acknowledgeAdjustments(sent, owner, brand, saved([]))).toBe(sent);
    expect(acknowledgeAdjustments(sent, owner, "other", saved([revision]))).toBe(sent);
    expect(acknowledgeAdjustments(sent, owner, brand, saved([{ ...revision, id: "other" }]))).toBe(sent);
    for (const change of [{ text: "other" }, { start: 0 }, { end: 2 }, { captionSide: undefined }]) {
      const wrong = { ...revision, transcript: [{ ...edited[0], ...change }] };
      expect(acknowledgeAdjustments(sent, owner, brand, saved([wrong]))).toBe(sent);
    }
    const resealed = { ...revision, transcriptProvenance: { recordId: "new" } } as EditRevision;
    expect(acknowledgeAdjustments(sent, owner, brand, saved([resealed]))).toEqual([]);
  });
  it("holds changed, imported or undone captions for review without overwriting the first base", () => {
    const changed = { clips: [], transcript: [{ ...original[0], text: "imported" }] };
    const fresh = { clips: [], transcript: structuredClone(original) };
    const more = editTranscriptDraft(first, scope, changed.transcript, lines =>
      lines.map(line => ({ ...line, end: 2 })));
    expect(matchesAdjustment(more[0], changed)).toBe(false);
    expect(matchesAdjustment(more[0], fresh)).toBe(true);
    expect(matchesAdjustment(more[0], { clips: [], transcript: [] })).toBe(false);
    expect(matchesAdjustment(more[0], { ...fresh, captionStyle: "next" })).toBe(true);
  });
  it("retains parent attribution for display-only placement, never for draft wording or timing", () => {
    expect(sameCaptionContent([{ ...original[0], captionSide: "right" }], original)).toBe(true);
    expect(sameCaptionContent([{ ...original[0], text: "two" }], original)).toBe(false);
    expect(sameCaptionContent([{ ...original[0], start: 0.2 }], original)).toBe(false);
  });
  it("validates before committing and normalizes whitespace without losing position", () => {
    expect(prepareTranscriptRevision(edited, 1)).toBeUndefined();
    expect(prepareTranscriptRevision([{ ...edited[0], start: 0.99, end: 1 }], 1)).toBeUndefined();
    expect(prepareTranscriptRevision([{ ...edited[0], end: Number.NaN }], 2)).toBeUndefined();
    expect(prepareTranscriptRevision([{ ...edited[0], text: " two " }, { ...original[0], text: " " }], 2)).toEqual(edited);
    expect(prepareTranscriptRevision([], 2)).toEqual([]);
  });
});
