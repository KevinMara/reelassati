// Shared with the UI so rendering a saved note never loads the planning algorithms.
export const ORIGINAL_FRAME_NOTE =
  "Kept the original framing because the proposed zoom had no matching cue in this shot.";
export const CAMERA_CONTINUITY_NOTE =
  "Adjusted the camera movement to keep the framing continuous.";
export const CLOSING_TEXT_NOTE =
  "Kept the color grade and removed the proposed fade so the closing text stays visible.";
export const EDGE_NOTE =
  "Eased back to the original framing before the moving foreground reached the side.";
export const SCORE_ROOM_NOTE =
  "Lowered the music slightly to keep the quieter part of the recording audible.";
export const TRAVEL_NOTE =
  "Reduced the proposed zoom to keep the slow movement of the bright detail visible.";
export const FOCUS_NOTE =
  "Aligned the outline to the demonstrated area in the fitted video.";
export const STYLE_CALLOUT_NOTE =
  "The editable labels use the saved typeface and colors. Each follows the matching caption, and the answer waits for the visible change.";

export const EDITORIAL_REPAIR_NOTES: readonly string[] = [
  CAMERA_CONTINUITY_NOTE,
  ORIGINAL_FRAME_NOTE,
  CLOSING_TEXT_NOTE,
  EDGE_NOTE,
  TRAVEL_NOTE,
  SCORE_ROOM_NOTE,
  FOCUS_NOTE,
  STYLE_CALLOUT_NOTE,
];
