import { expect, it } from "vitest";
import { INTERFACE_LANGUAGE_CODES } from "@contracts/interface-language";
import { VIDEO_DELIVERY_MISMATCH } from "@contracts/video-controls";
import { supportingShotsUi } from "./locales/ui-supporting-shots";

it.each(INTERFACE_LANGUAGE_CODES)("provides distinct delivery and recovery messages in %s", code => {
  const keys = [VIDEO_DELIVERY_MISMATCH, "Check video status", "I want a separate video"];
  const messages: Record<string, string> = supportingShotsUi[code];
  const values = keys.map(key => messages[key]);
  expect(values.every(value => value?.trim().length > 0)).toBe(true);
  expect(new Set(values).size).toBe(values.length);
  if (code !== "en") expect(values.some(value => keys.includes(value))).toBe(false);
});
