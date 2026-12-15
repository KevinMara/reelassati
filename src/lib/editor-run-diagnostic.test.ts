import { describe, expect, it } from "vitest";
import { editorRunDiagnostic } from "./editor-run-diagnostic";

describe("editor run diagnostics", () => {
  it("identifies local speech failures without emitting words, URLs or arbitrary values", () => {
    const error = { speechIssue: "word-clock", message: "private audio", cause: "private URL" };
    expect(editorRunDiagnostic("speech", error)).toEqual({
      stage: "speech", status: null, kind: "request-or-validation", speechIssue: "word-clock",
    });
    expect(editorRunDiagnostic("apply", error)).not.toHaveProperty("speechIssue");
    expect(editorRunDiagnostic("speech", { speechIssue: "private" })).not.toHaveProperty("speechIssue");
  });
  it("retains only allowlisted delivery reasons", () => {
    expect(
      editorRunDiagnostic("planning", {
        status: 502,
        deliveryIssue: "incomplete"
      })
    ).toEqual({
      stage: "planning",
      status: 502,
      kind: "transport-or-client",
      delivery: "incomplete"
    });
    expect(
      editorRunDiagnostic("planning", {
        status: 502,
        deliveryIssue: "private URL"
      })
    ).not.toHaveProperty("delivery");
  });
  it("keeps only bounded stage, status and category without private error content", () => {
    expect(
      editorRunDiagnostic("source-review", {
        status: 503,
        name: "private token",
        message: "private transcript",
        url: "private media",
        reference: "private account",
      })
    ).toEqual({
      stage: "source-review",
      status: 503,
      kind: "request-or-validation",
    });
    expect(
      editorRunDiagnostic(
        "activity-save",
        new TypeError("Failed to fetch secret URL")
      )
    ).toEqual({
      stage: "activity-save",
      status: null,
      kind: "transport-or-client",
    });
    expect(editorRunDiagnostic("planning", { status: Infinity })).toEqual({
      stage: "planning",
      status: null,
      kind: "request-or-validation",
    });
  });
});
