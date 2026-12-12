import { useId, useState, type FormEvent, type KeyboardEvent } from "react";
import { validateVideoImportUrl } from "@contracts/public-video";
import { useUiText } from "@/lib/i18n/ui";

/** Validate immediately for the action button. Explain an invalid entry only
 * after a paste, blur or Enter, and clear the message as the user edits. */
export function useVideoLinkValidation(value: string) {
  const ui = useUiText();
  const id = useId();
  const [checked, setChecked] = useState(false);
  const valid = validateVideoImportUrl(value) === null;
  const message =
    checked && !valid && value.trim()
      ? ui("Paste the full HTTPS link to a public video post or an MP4, MOV or WebM file.")
      : "";
  return {
    id,
    valid,
    message,
    inputProps: {
      "aria-invalid": message ? true : undefined,
      "aria-describedby": message ? id : undefined,
      onInput(event: FormEvent<HTMLInputElement>) {
        setChecked((event.nativeEvent as InputEvent).inputType === "insertFromPaste");
      },
      onBlur() {
        setChecked(true);
      },
      onKeyDown(event: KeyboardEvent<HTMLInputElement>) {
        if (event.key === "Enter" && !event.nativeEvent.isComposing)
          setChecked(true);
      },
    },
  };
}
