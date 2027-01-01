import { describe, expect, it } from "vitest";
import { normalizeEditorChatState } from "@contracts/editor-chat-state";
import { INTERFACE_LANGUAGE_CODES } from "@contracts/interface-language";
import type { EditProject } from "@contracts/workspace";
import { uiLocales } from "@/lib/i18n/locales/ui";
import {
  autoEditDirectionInput,
  autoEditOptionInputs,
  autoEditRetryOptions,
  autoEditStyleCanvasInput,
  autoEditRetryDirection,
  displayAutoEditInput,
} from "./auto-edit-direction";

const ui = (language: string) => (key: string) =>
  uiLocales[language][key] ?? key;

function reopen(style: string) {
  const saved = {
    messages: [
      {
        id: "run-input",
        role: "user",
        text: "Auto-edit",
        createdAt: "2026-12-10T12:00:00Z",
        inputDetails: [autoEditDirectionInput(style)],
      },
    ],
  };
  return normalizeEditorChatState(JSON.parse(JSON.stringify(saved)))!
    .messages[0].inputDetails![0];
}

describe("Auto-edit direction in saved activity and retry", () => {
  it.each(INTERFACE_LANGUAGE_CODES)(
    "restores a legacy %s blank using its own label and fallback",
    language => {
      const t = ui(language);
      const label = t("Describe the style and outcome");
      const fallback = t("Automatic");
      expect(autoEditRetryDirection({ label, value: fallback })).toBe("");
      const literal = fallback === "Automatic" ? "Automatico" : "Automatic";
      expect(autoEditRetryDirection({ label, value: literal })).toBe(literal);
      const explicit = fallback + " — keep the whole interview";
      expect(autoEditRetryDirection({ label, value: explicit })).toBe(explicit);
    }
  );

  it("keeps a blank raw direction and localizes only the displayed fallback", () => {
    const detail = reopen("   ");
    expect(detail.value).toBe("");
    for (const language of INTERFACE_LANGUAGE_CODES) {
      const t = ui(language);
      expect(displayAutoEditInput(detail, t)).toEqual({
        label: t("Describe the style and outcome"),
        value: t("Automatic"),
      });
      expect(autoEditRetryDirection(detail)).toBe("");
    }
  });

  it("preserves literal directions equal to the displayed fallback after language changes", () => {
    for (const language of INTERFACE_LANGUAGE_CODES) {
      const explicit = ui(language)("Automatic");
      const detail = reopen(explicit);
      expect(displayAutoEditInput(detail, ui("it")).value).toBe(explicit);
      expect(autoEditRetryDirection(detail)).toBe(explicit);
    }
  });

  it("leaves missing and unrelated activity details alone", () => {
    const detail = { label: "Style", value: "Automatic" };
    expect(autoEditRetryDirection()).toBeUndefined();
    expect(autoEditRetryDirection(detail)).toBeUndefined();
    expect(displayAutoEditInput(detail, ui("fr"))).toBe(detail);
  });
});

describe("Reopen the failed Auto-edit with the submitted scope", () => {
  const request = autoEditDirectionInput("");
  const off = {
    ending: false,
    captions: false,
    stock: false,
    duration: { mode: "none" as const },
  };
  const project = {
    id: "portrait",
    aspectRatio: "9:16",
    frameRate: 30,
    editStyleTemplate: {
      id: "selected-id",
      name: "Landscape",
      source: "edit",
      blueprint: { aspectRatio: "16:9", frameRate: 60 },
    },
  } as EditProject;
  const style = project.editStyleTemplate!;
  const canvas = autoEditStyleCanvasInput(project)!;
  it("keeps paid generation off on retry without converting the original choice to a new consent",()=>{
    const veto=autoEditOptionInputs({...off,stock:true,generateMedia:false});
    const allowed=autoEditOptionInputs({...off,stock:true,generateMedia:true});
    expect(autoEditRetryOptions([request,...veto,...allowed])).toMatchObject({stock:true,generateMedia:false});
    expect(autoEditRetryOptions([request,...allowed])).not.toHaveProperty("generateMedia");
    const row=veto.find(d=>d.label==="Generate new images and videos")!;
    expect(displayAutoEditInput(row,ui("it")).label).toBe("Genera nuove immagini e nuovi video");
    for (const language of INTERFACE_LANGUAGE_CODES)
      if(language!=="en")expect(displayAutoEditInput(row,ui(language)).label,language).not.toBe(row.label);
  });

  it("restores the explicit style canvas after normalization without exposing internal identities", () => {
    const saved = normalizeEditorChatState(
      JSON.parse(
        JSON.stringify({
          messages: [
            {
              id: "retry-input",
              role: "user",
              text: "AI auto-edit",
              createdAt: "2026-12-14T10:00:00.000Z",
              inputDetails: [
                request,
                { label: "Style", value: style.name },
                canvas,
                ...autoEditOptionInputs(off),
              ],
            },
          ],
        })
      )
    )!.messages[0].inputDetails!;
    expect(autoEditRetryOptions(saved, project)).toEqual({
      ...off,
      useStyleCanvas: true,
    });
    expect(autoEditRetryOptions(saved)).toEqual(off);
    for (const language of INTERFACE_LANGUAGE_CODES) {
      const t = ui(language);
      expect(displayAutoEditInput(saved[2], t)).toEqual({
        label: `${t("Aspect ratio")} · ${t("Frame rate")}`,
        value: `${t("Style")} · 16:9 · 60 fps`,
      });
    }
  });

  it("requires the same active style, target and original canvases on the same project", () => {
    const saved = [request, canvas];
    const blueprint = style.blueprint!;
    for (const other of [
      { ...project, id: "copy" },
      { ...project, frameRate: 24 as const },
      { ...project, aspectRatio: "1:1" as const },
      { ...project, editStyleTemplate: undefined },
      {
        ...project,
        editStyleTemplate: { ...style, id: "same-name-different-id" },
      },
      {
        ...project,
        editStyleTemplate: { ...style, source: "reference" as const },
      },
      { ...project, editStyleTemplate: { ...style, blueprint: undefined } },
      {
        ...project,
        editStyleTemplate: {
          ...style,
          blueprint: { ...blueprint, frameRate: 50 as const },
        },
      },
      {
        ...project,
        editStyleTemplate: {
          ...style,
          blueprint: { ...blueprint, aspectRatio: "1:1" as const },
        },
      },
    ])
      expect(autoEditRetryOptions(saved, other)).toEqual({});
    expect(
      autoEditStyleCanvasInput({
        ...project,
        aspectRatio: "16:9",
        frameRate: 60,
      })
    ).toBeUndefined();
    expect(
      autoEditRetryOptions(saved, { ...project, frameRate: undefined })
    ).toEqual({ useStyleCanvas: true });
  });

  it("never infers permission from an old localized display, an unrelated message or ambiguous details", () => {
    const legacy = {
      label: "Aspect ratio · Frame rate",
      value: "Style · 16:9 · 60 fps",
    };
    for (const details of [
      [request, { label: "Style", value: style.name }, legacy],
      [request, { ...legacy, value: "Original · 9:16 · 30 fps" }],
      [request, { ...canvas, value: legacy.value }],
      [request, canvas, canvas],
      [request, { ...canvas, value: canvas.value + "?" }],
      [canvas],
    ])
      expect(autoEditRetryOptions(details, project)).toEqual({});
  });
  it.each(INTERFACE_LANGUAGE_CODES)(
    "restores legacy %s options even when the editor language has changed",
    language => {
      const t = ui(language);
      const toggles = [
        {
          label: t("Detect ending from content automatically"),
          value: t("On"),
        },
        { label: t("Transcribe and caption footage"), value: t("Off") },
        { label: t("Stock media"), value: t("Off") },
      ];
      const duration = {
        label: t("Edit duration"),
        value: t("No target duration"),
      };
      const old = {
        label: t("Describe the style and outcome"),
        value: t("Automatic"),
      };
      expect(autoEditRetryOptions([old, duration, ...toggles])).toEqual({
        ...off,
        ending: true,
      });
      expect(
        autoEditRetryOptions([
          request,
          ...toggles,
          { ...duration, value: "2.25–9 s" },
        ])
      ).toEqual({
        ...off,
        ending: true,
        duration: { mode: "range", minimumSeconds: 2.25, maximumSeconds: 9 },
      });
      const display = autoEditOptionInputs({ ...off, ending: true }).map(d =>
        displayAutoEditInput(d, t)
      );
      expect(display).toEqual([duration, ...toggles]);
    }
  );
  it("round trips all combinations after serializing and normalizing the workspace", () => {
    for (let i = 0; i < 16; i++) {
      const options = {
        stock: !!(i & 1),
        captions: !!(i & 2),
        ending: !!(i & 4),
        duration:
          i & 8
            ? {
                mode: "range" as const,
                minimumSeconds: 0.1,
                maximumSeconds: 14.5,
              }
            : off.duration,
      };
      const persisted = normalizeEditorChatState(
        JSON.parse(
          JSON.stringify({
            messages: [
              {
                id: "failed-run-input",
                role: "user",
                text: "Montaggio automatico",
                createdAt: "2026-12-12T07:35:06.250Z",
                inputDetails: [
                  request,
                  { label: "Style", value: "test" },
                  ...autoEditOptionInputs(options),
                ],
              },
            ],
          })
        )
      )!;
      expect(autoEditRetryOptions(persisted.messages[0].inputDetails)).toEqual(
        options
      );
    }
  });
  it("records the need for reviewed words without retaining the file or its contents", () => {
    const inputs = [
      autoEditDirectionInput(""),
      ...autoEditOptionInputs({ ...off, reviewedDialogue: true }),
    ];
    const saved = normalizeEditorChatState({
      messages: [
        {
          id: "retry-input",
          role: "user",
          text: "AI auto-edit",
          createdAt: "2026-12-13T10:00:00.000Z",
          inputDetails: inputs,
        },
      ],
    })!.messages[0].inputDetails;
    expect(autoEditRetryOptions(saved)).toMatchObject({
      reviewedDialogue: true,
    });
    const row = saved!.find(d => d.label === "Reviewed dialogue (SRT/VTT)")!;
    expect(row.value).toBe("On");
    expect(displayAutoEditInput(row, ui("it"))).toEqual({
      label: ui("it")(row.label),
      value: ui("it")("On"),
    });
    expect(
      autoEditRetryOptions([inputs[0], { ...row, value: "private.srt" }])
    ).toEqual({});
    expect(autoEditRetryOptions([row])).toEqual({});
  });

  it("ignores unrelated messages, invalid thresholds and unrecognized option values", () => {
    expect(
      autoEditRetryOptions([
        { label: "Style", value: "Automatic" },
        ...autoEditOptionInputs(off),
      ])
    ).toEqual({});
    expect(
      autoEditRetryOptions([
        request,
        { label: "Auto-edit duration", value: "5–2 s" },
        { label: "Stock media", value: "?" },
      ])
    ).toEqual({});
    expect(
      autoEditRetryOptions([
        request,
        { label: "Auto-edit duration", value: "2–Infinity s" },
        { label: "Auto-edit captions", value: "?" },
      ])
    ).toEqual({});
  });
});
