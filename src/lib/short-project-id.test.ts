import { describe, expect, it } from "vitest";
import type { EditProject } from "@contracts/workspace";
import type { SourceSpeech } from "@contracts/source-speech";
import { reusableShort, sameRecording, shortProjectId } from "./short-project-id";

const key = (projects: EditProject[], supplied?: SourceSpeech) =>
  shortProjectId("source", 4, 10, { projects }, supplied);
const cue = { id: "s1", start: 5, end: 6, text: "One." };
const speech = { assetId: "source", segments: [cue] };
const custom = { assetId: "source", segments: [{ ...cue, id: "parsed", text: "Done." }] };
const previous = (id: string, value: SourceSpeech = speech) =>
  ({ id, sourceSpeech: [value] }) as EditProject;

describe("same short with explicit dialogue changes", () => {
  it("preserves the reviewed destination and only reuses matching cuts", async () => {
    const request = (platform: EditProject["platform"], projects: EditProject[] = []) =>
      shortProjectId("source", 4, 10, { projects }, speech, false, platform);
    const names = ["tiktok", "instagram", "youtube"] as const;
    const saved = await Promise.all(names.map(async platform =>
      ({...previous(await request(platform)),platform})));
    expect(new Set(saved.map(p => p.id)).size).toBe(3);
    expect(saved[0].id).toBe(await key([], speech));
    for(const project of saved) {
      expect(await request(project.platform,saved)).toBe(project.id);
      const alternate = project.platform === "youtube" ? "instagram" : "youtube";
      expect(await request(project.platform,[{...project,platform:alternate}])).not.toBe(project.id);
    }
  });
  it("keeps equal wording with different speech warnings in separate variants", async () => {
    const base = await key([], speech);
    const warned = { ...speech, multilingualReview: true as const };
    const prior = previous(base, warned);
    expect(sameRecording(speech, warned)).toBe(false);
    expect(await key([prior], warned)).toBe(base);
    const manual = await key([prior], speech);
    expect(manual).not.toBe(base);
    expect(await key([prior, previous(manual)], speech)).toBe(manual);
    expect(await key([previous(base)], warned)).not.toBe(base);
    expect(reusableShort(prior, { projects: [prior] }, "source", 4, 10, speech)).toBe(false);
  });
  it("keeps a short with existing source captions separate from a previous double-caption edit", async () => {
    const old = await key([], speech);
    const protectedKey = (projects: EditProject[]) =>
      shortProjectId("source", 4, 10, { projects }, speech, true);
    const fresh = await protectedKey([previous(old)]);
    expect(fresh).not.toBe(old);
    expect(await protectedKey([previous(old), previous(fresh)])).toBe(fresh);
    expect(await key([previous(old), previous(fresh)], speech)).toBe(old);
  });

  it("preserves the historical project key and normal reopen path", async () => {
    const base = await key([]);
    expect(base).toBe("project-short-eabd91d2343d4c4ec9779916153bc92a");
    expect(await key([previous(base)])).toBe(base);
    expect(await key([], speech)).toBe(base);
    expect(await key([previous(base)], { ...custom, assetId: "elsewhere" })).toBe(base);
  });

  it("keeps a second version for corrected text, cue times and word timing", async () => {
    const base = await key([]);
    const originals = [previous(base)];
    const all = await Promise.all([custom, { ...speech, segments: [{ ...cue, end: 7 }] },
      { ...speech, segments: [{ ...cue, words: [{ text: "One.", start: 5.2, end: 5.7 }] }] },
    ].map(value => key(originals, value)));
    expect(new Set([base, ...all]).size).toBe(4);
    expect(await key([...originals, previous(all[0], custom)], custom)).toBe(all[0]);
    expect(await key([previous(all[0], custom)], custom)).toBe(all[0]);
    expect(originals[0].sourceSpeech?.[0].segments).toEqual([cue]);
  });

  it("ignores regenerated IDs and changes wholly outside the selected interval", async () => {
    const base = await key([]);
    expect(await key([previous(base)], { ...speech, segments: [
      { ...cue, id: "before", start: 0, end: 4, text: "Before" },
      { ...cue, id: "new-id" },
      { ...cue, id: "after", start: 10, end: 11 },
    ] })).toBe(base);
  });

  it("never revives a directly rejected transcript in place of a supplied correction", async () => {
    const base = await key([]);
    const rejected = previous(base, {
      ...speech, provenance: { recordId: "r", humanReview: { status: "rejected" } } as never,
    });
    expect(await key([rejected], speech)).not.toBe(base);
  });

  it("does not revive a bounded copy of a rejected source in either store", async () => {
    const base = await key([]);
    const range = previous(base, {
      ...speech, range: { start: 4, end: 10 }, parentSpeechRecordId: "parent",
    });
    const blocked = {
      ...speech, provenance: { recordId: "parent", humanReview: { status: "rejected" } } as never,
    };
    const alt = await key([range, previous("donor", blocked)], speech);
    expect(alt).not.toBe(base);
    expect(await shortProjectId("source", 4, 10, {
      projects: [range], analyzerReports: [{ assetId: "source", sourceSpeech: blocked } as never],
    }, speech)).toBe(alt);
    expect(await key([range, previous("other", { ...blocked, assetId: "other" })], speech)).toBe(base);
  });

  it("preserves edited and rejected variants and reuses the next eligible one", async () => {
    const base = previous(await key([]));
    const alt = await key([base], custom);
    const stale = previous(alt, speech);
    const invalid = previous(alt, {
      ...custom, provenance: { recordId: "r", humanReview: { status: "rejected" } } as never,
    });
    const next = await key([base, stale], custom);
    expect([base.id, alt]).not.toContain(next);
    expect(await key([base, invalid], custom)).toBe(next);
    expect(await key([base, invalid, previous(next, custom)], custom)).toBe(next);
  });

  it("rejects a conflicting first save while accepting a concurrent identical import", async () => {
    const a = previous(await key([], speech));
    expect(await key([], custom)).toBe(a.id);
    expect(reusableShort(a, { projects: [a] }, "source", 4, 10, custom)).toBe(false);
    expect(reusableShort(a, { projects: [a] }, "source", 4, 10, speech)).toBe(true);
  });

  it("deduplicates complete imported files without weakening receipt comparisons", () => {
    const other = { ...speech, segments: [{ ...cue, id: "uuid" }] };
    expect(sameRecording(speech, other)).toBe(true);
    expect(sameRecording(speech, custom)).toBe(false);
    expect(sameRecording(speech, { ...other, range: { start: 4, end: 10 } })).toBe(false);
    const signed = { recordId: "r" } as never;
    expect(sameRecording({ ...speech, provenance: signed }, { ...other, provenance: signed })).toBe(false);
  });
});
