import { describe, expect, it } from "vitest";
import { AI_PROVENANCE_SCHEME, AI_COMPLIANCE_POLICY_VERSION } from "./compliance";
import { editPlanningMedia } from "./edit-planning-media";
import type { Asset, EditProject } from "./workspace";

describe("edit planning Library context", () => {
  it("uses the newest factual review and excludes unavailable files and private URLs", () => {
    const uploaded = { createdAt: "2026-10-10", url: "/private", size: 1024 };
    const assets: Asset[] = [
      {
        ...uploaded, contentType: "video/mp4",
        id: "demo",
        name: "Product.mp4",
        kind: "video",
        status: "ready",
        duration: 9,
        url: "https://private.example/token",
        provenance: {
          recordId: "protected-record", origin: "ai-generated", operation: "video-generation",
          provider: "private-provider", model: "private-model", generatedAt: uploaded.createdAt,
          policyVersion: AI_COMPLIANCE_POLICY_VERSION,
          marking: {
            scheme: AI_PROVENANCE_SCHEME, method: "signed-record+sha256-fingerprint",
            status: "pending", publicToken: "private-token",
          },
        },
      },
      { ...uploaded, id: "image", name: "Still.png", contentType: "image/png", kind: "image", status: "ready" },
      { ...uploaded, id: "failed", name: "Failed.mp4", contentType: "video/mp4", kind: "video", status: "failed" },
      { ...uploaded, id: "script", name: "Notes", contentType: "text/plain", kind: "script", status: "ready" },
    ];
    const projects = [
      {
        sourceReviews: [
          {
            assetId: "demo",
            reviewedAt: "2026-11-01",
            summary: "Old recommendation",
            moments: [{ note: "Invent a product claim" }],
          },
        ],
      },
      {
        sourceReviews: [
          {
            assetId: "demo",
            reviewedAt: "2026-11-07",
            summary: "Private unrelated instructions",
            observations: [
              {
                start: 0,
                end: 3,
                visualEvidence: "A bottle rotates on a table",
              },
            ],
          },
        ],
      },
    ] as Pick<EditProject, "sourceReviews">[];
    const result = editPlanningMedia(assets, projects);
    expect(result.map(row => row.assetId)).toEqual(["demo", "image"]);
    expect(result[0].evidence?.observations?.[0].visualEvidence).toBe(
      "A bottle rotates on a table"
    );
    expect(result[1]).not.toHaveProperty("evidence");
    const serialized = JSON.stringify(result);
    expect(serialized).not.toContain("private.example");
    expect(serialized).not.toContain("Private unrelated");
    expect(serialized).not.toContain("Invent a product claim");
    expect(serialized).not.toContain("provenance");
    expect(serialized).not.toContain("private-token");
    expect(serialized).not.toContain("protected-record");
  });
});
