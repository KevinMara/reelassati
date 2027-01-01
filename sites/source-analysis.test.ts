import { expect, it } from "vitest";
import { unverifiedCopyGuidance } from "./source-analysis";

it("describes the submitted copy's actual track without claiming an original sound or ending", () => {
  const absent = unverifiedCopyGuidance(false);
  expect(absent).toContain("no audio track");
  expect(absent).toContain("Original sound is unknown");
  expect(unverifiedCopyGuidance(true)).toContain("has an audio track");
  expect(unverifiedCopyGuidance()).toContain("audio continuity are unknown");
  for (const known of [undefined, false, true]) {
    expect(unverifiedCopyGuidance(known)).not.toContain("full-duration audio");
    expect(unverifiedCopyGuidance(known)).toContain("ending to null");
  }
});
