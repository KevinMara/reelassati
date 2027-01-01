// Shared with the UI so rendering a saved note never loads the planning algorithms.
export const SCREEN_FIT_NOTE =
  "Widened the proposed framing to keep both ends of the recorded text visible.";
export const CAPTION_BAND_NOTE =
  "Adjusted the framing to leave space for the captions.";
export const ORIGINAL_FRAME_NOTE =
  "Kept the original framing because the proposed zoom had no matching cue in this shot.";
export const MARGIN_NOTE =
  "Kept the original framing to leave room for details near the edge.";
export const CAMERA_CONTINUITY_NOTE =
  "Adjusted the camera movement to keep the framing continuous.";
export const CLOSING_TEXT_NOTE =
  "Kept the color grade and removed the proposed fade so the closing text stays visible.";
export const EDGE_NOTE =
  "Eased back to the original framing before the moving foreground reached the side.";
export const SPEECH_ROOM_NOTE =
  "Lowered the sound effects to make the words easier to hear.";
export const SCORE_ROOM_NOTE =
  "Lowered the music slightly to keep the quieter part of the recording audible.";
export const FRAME_AND_SCORE_NOTE = ORIGINAL_FRAME_NOTE + " " + SCORE_ROOM_NOTE;
export const QUIET_ROOM_NOTE =
  "Lowered the proposed music level to make the softer sounds in the recording easier to hear.";
export const FRAME_AND_QUIET_NOTE = ORIGINAL_FRAME_NOTE + " " + QUIET_ROOM_NOTE;
export const TRAVEL_NOTE =
  "Reduced the proposed zoom to keep the slow movement of the bright detail visible.";
export const MARGIN_AND_SCORE_NOTE = MARGIN_NOTE + " " + SCORE_ROOM_NOTE;
export const MARGIN_AND_QUIET_NOTE = MARGIN_NOTE + " " + QUIET_ROOM_NOTE;
export const TRAVEL_AND_SCORE_NOTE = TRAVEL_NOTE + " " + SCORE_ROOM_NOTE;
export const TRAVEL_AND_QUIET_NOTE = TRAVEL_NOTE + " " + QUIET_ROOM_NOTE;
export const FOCUS_NOTE =
  "Aligned the outline to the demonstrated area in the fitted video.";
export const STYLE_CALLOUT_NOTE =
  "The editable labels use the saved typeface and colors. Each follows the matching caption, and the answer waits for the visible change.";

export const EDITORIAL_REPAIR_NOTES: readonly string[] = [
  SCREEN_FIT_NOTE,
  CAPTION_BAND_NOTE,
  CAMERA_CONTINUITY_NOTE,
  ORIGINAL_FRAME_NOTE,
  MARGIN_NOTE,
  CLOSING_TEXT_NOTE,
  EDGE_NOTE,
  TRAVEL_NOTE,
  // Match the exact pair before its final sentence.
  MARGIN_AND_QUIET_NOTE,
  MARGIN_AND_SCORE_NOTE,
  TRAVEL_AND_QUIET_NOTE,
  TRAVEL_AND_SCORE_NOTE,
  FRAME_AND_QUIET_NOTE,
  QUIET_ROOM_NOTE,
  FRAME_AND_SCORE_NOTE,
  SCORE_ROOM_NOTE,
  SPEECH_ROOM_NOTE,
  FOCUS_NOTE,
  STYLE_CALLOUT_NOTE,
];
