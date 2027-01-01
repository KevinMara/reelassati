import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";
import { ComparisonSession, createComparisonSession } from "@/components/analytics/comparison-handoff";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  createEmptyWorkspace,
  type WorkspaceDocument,
} from "@contracts/workspace";

const state = vi.hoisted(() => ({
  email: "owner-a@example.com",
  loading: false,
  workspace: null as WorkspaceDocument | null,
}));
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    user: { id: state.email, email: state.email },
    loading: false,
  }),
}));
vi.mock("@/providers/workspace", () => ({
  useWorkspace: () => ({
    workspace: state.workspace,
    loading: state.loading,
    saving: false,
    capabilities: { ai: true },
    getWorkspaceSnapshot: () => state.workspace,
    updateWorkspace: vi.fn(),
  }),
}));
vi.mock("@/components/studio/ReferenceStylePanel", () => ({
  ReferenceStylePanel: () => null,
}));

import ScriptGenerator from "./ScriptGenerator";
import VideoGenerator from "./VideoGenerator";
import VoiceNotes from "./VoiceNotes";
import { updateScriptDraft } from "@/lib/script-visual-plan";

beforeEach(() => {
  vi.stubGlobal("sessionStorage", { getItem: () => null });
  state.email = "owner-a@example.com";
  state.loading = false;
  state.workspace = createEmptyWorkspace(state.email);
  state.workspace.scripts.push({
    id: "private-draft-a",
    title: "Owner A private title",
    hook: "Owner A private opener",
    body: "Owner A private body",
    cta: "Owner A private CTA",
    fullScript:
      "Owner A private opener\n\nOwner A private body\n\nOwner A private CTA",
    platform: "tiktok",
    tone: "professional",
    duration: 30,
    language: "en",
    createdAt: "2026-10-10T00:00:00Z",
  });
});

function render(path = "/dashboard/scripts?script=private-draft-a") {
  return renderToStaticMarkup(
    createElement(
      MemoryRouter,
      { initialEntries: [path] },
      createElement(ScriptGenerator)
    )
  );
}

describe("script workspace bootstrap ownership", () => {
  it("only exposes explicit editorial experiments from analytics", () => {
    expect(render("/dashboard/script?experiment=payoff")).toContain(
      "Test a new ending. Keep the opening."
    );
    expect(render("/dashboard/script?experiment=opening")).toContain(
      "Test a new opening. Keep the ending."
    );
    expect(
      render("/dashboard/script?experiment=unexpectedMeter")
    ).not.toContain("unexpectedMeter");
  });
  it("shows a matched comparison only on its explicit Script handoff", () => {
    const session = createComparisonSession();
    session.send("script-test", "/dashboard/script?experiment=payoff", {
      platform: "youtube", age: 168, reach: "higher", shares: "lower",
      earlierWeak: { reach: "lower" },
    });
    const display = (ticket: string) => renderToStaticMarkup(createElement(
      MemoryRouter,
      { initialEntries: [{ pathname: "/dashboard/script", search: "?experiment=payoff",
        state: { comparisonTicket: ticket } }] },
      createElement(ComparisonSession.Provider, { value: session }, createElement(ScriptGenerator))
    ));
    const selected = display("script-test");
    expect(selected).toContain("Earlier result below median");
    expect(selected).toContain("Organic post · 168 h");
    expect(selected).toContain('<option value="youtube" selected="">YouTube Shorts</option>');
    expect(display("stale")).toContain("Hypothesis only");
    expect(display("stale")).not.toContain("Earlier result below median");
  });

  it("starts a new brief with Instagram and readable tone labels", () => {
    const html = render("/dashboard/script");
    expect(html).toContain(
      '<option value="instagram" selected="">Instagram Reels</option>'
    );
    expect(html).toContain(
      '<option value="energetic" selected="">Energetic</option>'
    );
    expect(html).toContain(
      '<option value="professional">Professional</option>'
    );
  });

  it("does not seed or display the prior owner's requested draft after an auth switch", () => {
    state.email = "owner-b@example.com";
    const html = render();
    expect(html).toContain("Opening your script workspace…");
    expect(html).not.toContain("Owner A private");
    expect(html).not.toContain("Save edits");
  });

  it("waits for the workspace load even when the displayed email still matches", () => {
    state.loading = true;
    const html = render();
    expect(html).toContain("Opening your script workspace…");
    expect(html).not.toContain("Owner A private");
    expect(html).not.toContain("Generate script ·");
  });

  it("opens the matching owner's legacy draft without requiring a writing pack", () => {
    const html = render();
    expect(html).toContain("Owner A private title");
    expect(html).toContain("Owner A private opener");
    expect(html).toContain("Owner A private body");
    expect(html).toContain("Owner A private CTA");
    expect(html).toContain("Save edits");
    expect(html).toContain("No writing plan is stored with this draft.");
    expect(html).toContain("Draft · Spoken");
    expect(html).toContain("Planned time");
    expect(html).not.toContain("Shooting proposal from the draft");
    expect(html).not.toContain("Opening your script workspace…");
  });

  it("shows a separate one-shot proposal on an eligible saved script at no generation cost", () => {
    const draft = state.workspace!.scripts[0];
    Object.assign(draft, {
      title:"Una foglia gialla", language:"it", duration:15,
      hook:"Ecco il risultato: piano unico, foglia gialla, senza tagli.",
      body:"La foglia esce di scena.", cta:"Prova anche tu.",
    });
    draft.fullScript = [draft.hook, draft.body, draft.cta].join(" ");
    const html = render();
    expect(html).toContain("Proposta di ripresa ricavata dal testo");
    expect(html).toContain("Foglia gialla in piano sequenza");
    expect(html).toContain("Free to use · no AI credits");
    expect(html).not.toContain("No writing plan is stored");
    expect(draft.writingPack).toBeUndefined();
  });
});

describe("saved script to video handoff", () => {
  it("keeps a held selection out of the dialogue fallback and shows the supported replacement from zero", () => {
    const draft = state.workspace!.scripts[0];
    const hook = "Who won?", body = "Zoe won gold. Kim won silver.";
    const bad = "Zoe won silver.", good = "Zoe won gold.";
    const fullScript = hook + " " + body;
    Object.assign(draft, { hook, body, cta: "", fullScript });
    draft.writingPack = {
      version: 1, clock: "planned", scriptText: fullScript,
      hooks: Array.from({ length: 10 }, (_, i) => ({
        rank: i + 1, spoken: [hook, bad, good][i] ?? "Alternative " + i,
        screenText: "Screen " + i, reason: "Show the results.",
        visual: "Open on the medal ceremony.", payoffBeat: 2,
      })),
      beats: [
        { start: 0, end: 3, spoken: hook, visual: "An empty track.", screenText: "" },
        { start: 3, end: 30, spoken: body, visual: "Show the table.", screenText: "" },
      ],
      alternateCtas: ["One.", "Two."],
    };
    const video = (opening: string) => {
      state.workspace!.scripts[0] = updateScriptDraft(draft, "hook", opening);
      return renderToStaticMarkup(
        createElement(
          MemoryRouter, { initialEntries: ["/dashboard/video?script=" + draft.id] },
          createElement(VideoGenerator)
        )
      );
    };
    const voice = () => renderToStaticMarkup(
      createElement(
        MemoryRouter, { initialEntries: ["/dashboard/voice?script=" + draft.id] },
        createElement(VoiceNotes)
      )
    );
    const rejected = video(bad);
    expect(rejected).toContain("Check factual claims");
    expect(rejected).not.toContain(bad);
    const heldVoice = voice();
    expect(heldVoice).toContain("Check factual claims");
    expect(heldVoice).not.toContain(bad);
    expect(heldVoice).toContain("/dashboard/script?script=" + draft.id);
    const accepted = video(good);
    const acceptedVoice = voice();
    expect(acceptedVoice).toContain(good);
    expect(acceptedVoice).not.toContain("Check factual claims");
    expect(accepted).toContain("Planned time · 0–3s");
    expect(accepted).toContain("Spoken · " + good);
    expect(accepted).toContain("On screen · Screen 2");
    expect(accepted).toContain("Open on the medal ceremony.");
    expect(accepted).not.toContain("An empty track.");
    expect(accepted).not.toContain("revise the beat plan");
    expect(accepted).not.toContain("Subtle handheld movement");
    const route = (query: string) => renderToStaticMarkup(
      createElement(
        MemoryRouter, { initialEntries: ["/dashboard/video" + query] },
        createElement(VideoGenerator)
      )
    );
    expect(route("")).toContain("UGC phone capture");
    expect(route("?script=" + draft.id + "&template=ugc_iphone")).toContain("Subtle handheld movement");
    expect(route("?script=" + draft.id + "&template=studio_professional")).toContain("stable eye-level camera");
    expect(route("?script=" + draft.id + "&template=unknown")).not.toContain("Subtle handheld movement");
  });
});
