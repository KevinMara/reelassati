import { describe, expect, it } from "vitest";
import {
  AI_TEXT_MARKER_PREFIX,
  AI_TEXT_MARKER_SUFFIX,
  appendTextProvenanceMarker,
  extractTextProvenanceToken,
} from "@contracts/compliance";
import { speechCharacterCount, speechCreditCost } from "@contracts/billing";
import { newVoiceId } from "@contracts/voices";
import { speechCopy } from "./speech-copy";

describe("saved script and pasted copy in Voice", () => {
  const token = "sample_token_123456789";
  const mark = (value: string) => appendTextProvenanceMarker(value, token);

  it.each([1, 186, 200, 201, 1_000])(
    "quotes only the %i spoken characters and leaves the saved marker in place",
    n => {
      const plain = "á".repeat(n - 1) + "😀";
      const stored = mark(plain);
      const count = speechCharacterCount(speechCopy(stored));
      expect(count).toBe(n);
      expect(speechCreditCost(count, newVoiceId(true), undefined, true)).toBe(
        Math.ceil(n / 200)
      );
      expect(extractTextProvenanceToken(stored)).toBe(token);
    }
  );

  it("preserves tags, marks, whitespace and later words across multiple pasted scripts", () => {
    const first = "[calm]\nالسَّلَامُ 3.2%";
    const second = "मेरी माँ। e\u0301";
    expect(speechCopy(mark(first) + "\n" + mark(second) + " Fine.")).toBe(
      first + "\n" + second + " Fine."
    );
    expect(speechCopy(mark(""))).toBe("");
  });

  it("never truncates the text after an incomplete or unrelated tag sequence", () => {
    const partial = AI_TEXT_MARKER_PREFIX + "keep these words";
    const other = partial + AI_TEXT_MARKER_SUFFIX + " and these";
    expect(speechCopy(partial)).toBe(partial);
    expect(speechCopy(other + mark("!"))).toBe(other + "!");
  });
});
