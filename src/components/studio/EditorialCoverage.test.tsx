import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { EditorialCoverage } from "./EditorialCoverage";
import type { EditorialCoverageReview } from "@contracts/editorial-coverage";
import type { EditOperation } from "@contracts/workspace";
import { editorCoverageUi } from "@/lib/i18n/locales/ui-editor-coverage";

const review: EditorialCoverageReview = {
  version: 1,
  status: "partial",
  scenes: [
    {
      sceneId: "scene:0",
      start: 0,
      end: 5,
      purpose: "Show the missing step",
      decision: "improve",
      reason: "The source introduces the subject without demonstrating it.",
      speechIds: ["speech:0"],
      observationIndexes: [],
      operationIds: ["grade"],
      issues: ["cosmetic-only"],
    },
    {
      sceneId: "scene:1",
      start: 5,
      end: 10,
      purpose: "Retain the clear result",
      decision: "preserve",
      reason: "The prop and measured words already show the result.",
      speechIds: ["speech:1"],
      observationIndexes: [],
      operationIds: [],
      issues: [],
    },
  ],
};
describe("chat content decisions", () => {
  it("shows unresolved content alongside a supported preserve reason, separate from video", () => {
    const html = renderToStaticMarkup(
      <EditorialCoverage review={review} ui={text => text} />
    );
    expect(html).toContain("Content decisions");
    expect(html).toContain(
      "The planned operations do not resolve this content need."
    );
    expect(html).toContain(
      "The prop and measured words already show the result."
    );
    expect(html).toContain('data-content-decision="preserve"');
    expect(html).not.toContain("<video");
    expect(html).not.toContain("<canvas");
  });
  it("keeps a legacy omitted title out of the Italian delivery details even if a trim survived", () => {
    const saved: EditorialCoverageReview = { ...review, scenes: [
      { ...review.scenes[0], reason: "A distinct confirmation cue marks the corrected details.", operationIds: ["trim"], issues: ["missing-operation"] },
      review.scenes[1],
    ] };
    const html = renderToStaticMarkup(<EditorialCoverage review={saved} ui={key => editorCoverageUi.it[key] ?? key} />);
    expect(html).not.toContain("A distinct confirmation cue");
    expect(html).toContain("Le operazioni previste non risolvono");
    expect(html).toContain(review.scenes[1].reason);
  });
  it("shows only the accepted operations on reopening the v292 confirmation scene", () => {
    const operations: Array<Pick<EditOperation, "id" | "label" | "status">> = [
      { id: "2ef455bb-f7fb-4b7a-a0c1-7351e2172fe3", label: "Trim static tail", status: "accepted" },
      { id: "a47f1c4d-d3d5-4815-b15a-6f5ca86d45ea", label: "Confirmation cue", status: "accepted" },
    ];
    const historical: EditorialCoverageReview = { ...review, scenes: [{
      ...review.scenes[0], sceneId: "scene:2", start: 10.5, end: 16.5, issues: ["missing-operation"],
      reason: "The planned operations do not resolve this content need.", operationIds: operations.map(op => op.id),
    }] };
    const render = (changes: typeof operations) => renderToStaticMarkup(<EditorialCoverage
      review={historical} appliedChanges={changes} ui={key => editorCoverageUi.it[key] ?? key} />);
    const html = render([...operations, { id: "38fced2e-19dc-4d51-890b-b84bde058ece", label: "First take cue", status: "accepted" }]);
    expect(html).toContain("Modifiche mantenute: Trim static tail · Confirmation cue");
    expect(html).not.toContain("First take cue");
    const rejected = render([operations[0], { ...operations[1], status: "rejected" }]);
    expect(rejected).toContain("Modifiche mantenute: Trim static tail");
    expect(rejected).not.toContain("Confirmation cue");
  });
  it("has complete nonempty UI copy in all 28 supported locales", () => {
    expect(Object.keys(editorCoverageUi)).toHaveLength(28);
    for (const entries of Object.values(editorCoverageUi)) {
      expect(Object.keys(entries)).toEqual(Object.keys(editorCoverageUi.en));
      expect(
        Object.values(entries).every(
          value => typeof value === "string" && value.trim()
        )
      ).toBe(true);
      expect(entries["Content decisions need review: {count}."]).toContain(
        "{count}"
      );
    }
    const html = renderToStaticMarkup(
      <EditorialCoverage
        review={review}
        ui={text => editorCoverageUi.it[text] ?? text}
      />
    );
    expect(html).toContain("Scelte sui contenuti");
    expect(html).toContain("Le operazioni previste non risolvono");
  });
});
