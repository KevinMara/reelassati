import { it, expect } from "vitest";
import { parseGradeOnlyRequest } from "./grade-only";
import { editPlanningCredits, smallRevision } from "./revision-tariff";
import type { EditProject } from "./workspace";

const project = {
  duration: 14.701,
  clips: [
    {
      id: "first",
      track: "video",
      assetId: "original",
      start: 0,
      duration: 14.701,
      inPoint: 0,
      outPoint: 14.701,
      speed: 1,
      volume: 1,
      locked: false,
      muted: false,
    },
  ],
  transcript: [],
  proposedChanges: [],
} as unknown as EditProject;

it.each([
  "Modifica solo il colore dai secondi 3 a 6. Conserva tutto il resto.",
  "Correggi solo il colore tra 3 e 6 secondi. Non toccare altro.",
  "Regola solamente i colori dal secondo 3 al secondo 6.",
  "Conserva il resto, cambia il colore da 3s a 6s.",
  "Modifica il colore tra i secondi 3 e 6. Mantieni tutto il resto invariato.",
  "Aggiusta esclusivamente il colore fra 3 e 6 secondi.",
  "Cambia i colori solo da 00:03 a 00:06.",
  "Correzione: per favore, modifica unicamente il colore dai 3 ai 6 secondi!",
  "Please adjust only the color from seconds 3 to 6. Leave the rest untouched.",
  "Change just the colours between 3 and 6 seconds.",
  "Correct the colour between seconds 3 and 6 and keep everything else intact.",
  "Only change the color from 00:03 to 00:06.",
])(
  "routes a single exact grade without buying a full source review: %s",
  prompt => {
    expect(parseGradeOnlyRequest(prompt)).toEqual({ start: 3, end: 6 });
    expect(smallRevision(project, { prompt })).toEqual({
      kind: "grade",
      start: 3,
      end: 6,
    });
    expect(editPlanningCredits(project, { prompt }, true)).toBe(2);
    expect(editPlanningCredits(project, { prompt }, false)).toBe(5);
    expect(
      smallRevision(project, { prompt, range: { start: 0, end: 6 } })
    ).toBeUndefined();
    expect(
      smallRevision(
        { ...project, clips: [{ ...project.clips[0], locked: true }] },
        { prompt }
      )
    ).toBeUndefined();
  }
);
it.each([
  "Non modificare solo il colore tra 3 e 6 secondi.",
  "Modifica solo il colore della camicia da 3 a 6 secondi. Conserva tutto il resto.",
  "Regola i colori da 3 a 6 secondi.",
  "Cambia solo il colore tra 3 e 6 secondi e aggiungi un titolo.",
  "Modifica il colore tra 3 e 6 secondi. Conserva il resto se possibile.",
  "Change just the font color between seconds 3 and 6.",
  "Only change the colors from 3 to 6 seconds, particularly the car.",
  "Do not correct the color from 3 to 6 seconds. Preserve everything else.",
  "Just change the color of the caption from 3 to 6 seconds.",
  "Only adjust color on my second shot.",
])(
  "keeps denied, mixed and object-specific directions outside the grade route: %s",
  prompt => {
    expect(parseGradeOnlyRequest(prompt)).toBeUndefined();
    expect(smallRevision(project, { prompt })).toBeUndefined();
  }
);
it.each([
  "Modifica solo il colore dai secondi 6 a 3. Conserva tutto il resto.",
  "Regola solamente i colori da 3 a 3 secondi.",
  "Only change the color from 00:99 to 02:28.",
  "Cambia esclusivamente il colore tra i secondi 3 e 6 o 8 e 10.",
  "Modifica solo il colore dai secondi 3 a",
])("refuses a broken time range before planning: %s", prompt => {
  expect(() => parseGradeOnlyRequest(prompt)).toThrow("Cannot isolate");
});
