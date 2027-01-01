import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { EditorialCoverage } from "./EditorialCoverage";
import { loadUiLocale } from "@/lib/i18n/load-ui-locale";
import {
  CAMERA_CONTINUITY_NOTE,
  EDGE_NOTE,
  TRAVEL_NOTE,
  FOCUS_NOTE,
  STYLE_CALLOUT_NOTE,
} from "@contracts/editorial-repair-notes";
import { INTERFACE_LANGUAGE_CODES } from "@contracts/interface-language";
import type { EditorialCoverageReview } from "@contracts/editorial-coverage";
import { normalizeEditorialCoverage, preservedSourceScenes, reviewAppliedEditorialCoverage, reviewEditorialCoverage } from "@contracts/editorial-coverage";
import { buildEditPlanningContext } from "@contracts/edit-planning-context";
import { AI_COMPLIANCE_POLICY_VERSION, AI_PROVENANCE_SCHEME } from "@contracts/compliance";
import type { Asset, EditProject } from "@contracts/workspace";
import type { EditOperation } from "@contracts/workspace";
import { editorCoverageUi } from "@/lib/i18n/locales/ui-editor-coverage";
import { editorReceiptUi } from "@/lib/i18n/locales/ui-editor-receipts";
import { captionReceiptCoverage, savedAutoEditPlan, savedContentDecisions } from "@/lib/autonomous-result-receipt";
import { normalizeEditorChatState } from "@contracts/editor-chat-state";
import type { EditorChatMessage } from "@contracts/editor-chat";

const review: EditorialCoverageReview = {
  version: 1,
  status: "partial",
  scenes: [
    {
      sceneId: "scene:0",
      start: 0,
      end: 5,
      purpose: "Show the missing step",
      decision: "improve",
      reason: "The source introduces the subject without demonstrating it.",
      speechIds: ["speech:0"],
      observationIndexes: [],
      operationIds: ["grade"],
      issues: ["cosmetic-only"],
    },
    {
      sceneId: "scene:1",
      start: 5,
      end: 10,
      purpose: "Retain the clear result",
      decision: "preserve",
      reason: "The prop and measured words already show the result.",
      speechIds: ["speech:1"],
      observationIndexes: [],
      operationIds: [],
      issues: [],
    },
  ],
};
describe("chat content decisions", () => {
  it("offers localized jumps inside the existing disclosure only for verified times", async () => {
    for (const language of INTERFACE_LANGUAGE_CODES) {
      const copy = await loadUiLocale(language);
      const ui = (key: string) => copy[key] ?? key;
      if (language !== "en") for (const key of ["Hook", "Payoff"])
        expect(ui(key), language + " " + key).not.toBe(key);
      const controls = renderToStaticMarkup(<EditorialCoverage review={review}
        moments={[{role:"opening",at:1.5},{role:"payoff",at:15.760000000000002}]}
        onSeek={() => {}} ui={ui}/>);
      expect(controls.match(/<button/g), language).toHaveLength(2);
      expect(controls,language).toContain("15.76s");
      expect(controls.indexOf("<button")).toBeGreaterThan(controls.indexOf("</summary>"));
      expect(renderToStaticMarkup(<EditorialCoverage review={review} ui={ui}/>)).not.toContain("<button");
    }
  });
  it("labels the actual planning copy without suggesting that it was original footage", () => {
    const render = (audio:boolean) => renderToStaticMarkup(
      <EditorialCoverage review={review} sources={[{assetId:"a",input:"indirect",reviewCopy:{clocks:"browser",fps:29.97,audio}}]}
        ui={(text,args) => text.replace("{{fps}}",String(args?.fps))}/>
    );
    expect(render(false)).toContain("Full-duration video copy · 29.97 fps · No audio track");
    expect(render(true)).toContain("The provider controls internal frame sampling.");
    expect(render(true)).not.toMatch(/Original media supplied|No audio track|No pictures supplied/);
  });
  it.each(INTERFACE_LANGUAGE_CODES)("translates only exact scene repair notes in %s", language => {
    const catalog: Record<string, string> = editorReceiptUi[language];
    for (const reason of [
      CAMERA_CONTINUITY_NOTE,
      EDGE_NOTE,
      TRAVEL_NOTE,
      FOCUS_NOTE,
      STYLE_CALLOUT_NOTE,
    ]) {
      const shown = catalog[reason];
      expect(shown?.trim()).toBeTruthy();
      if (language !== "en") expect(shown).not.toBe(reason);
      const authored = `Keep this explanation. ${reason}`;
      const saved = { ...review, scenes: [
        { ...review.scenes[0], reason },
        { ...review.scenes[1], reason: authored },
      ] };
      const html = renderToStaticMarkup(
        <EditorialCoverage review={saved} ui={key => catalog[key] ?? key} />
      );
      expect(html).toContain(`>${renderToStaticMarkup(<>{shown}</>)}<`);
      if (language !== "en") expect(html).not.toContain(`>${reason}<`);
      expect(html).toContain(authored);
      expect(saved.scenes[0].reason).toBe(reason);
    }
  });

  it("shows unresolved content alongside a supported preserve reason, separate from video", () => {
    const html = renderToStaticMarkup(
      <EditorialCoverage review={review} ui={text => text} />
    );
    expect(html).toContain("Content decisions");
    expect(html).toContain(
      "The planned operations do not resolve this content need."
    );
    expect(html).toContain(
      "The prop and measured words already show the result."
    );
    expect(html).toContain('data-content-decision="preserve"');
    expect(html).not.toContain("<video");
    expect(html).not.toContain("<canvas");
  });
  it("keeps a legacy omitted title out of the Italian delivery details even if a trim survived", () => {
    const saved: EditorialCoverageReview = { ...review, scenes: [
      { ...review.scenes[0], reason: "A distinct confirmation cue marks the corrected details.", operationIds: ["trim"], issues: ["missing-operation"] },
      review.scenes[1],
    ] };
    const html = renderToStaticMarkup(<EditorialCoverage review={saved} ui={key => editorCoverageUi.it[key] ?? key} />);
    expect(html).not.toContain("A distinct confirmation cue");
    expect(html).toContain("Le operazioni previste non risolvono");
    expect(html).toContain(review.scenes[1].reason);
  });
  it("shows only the accepted operations on reopening the v292 confirmation scene", () => {
    const operations: Array<Pick<EditOperation, "id" | "label" | "status">> = [
      { id: "2ef455bb-f7fb-4b7a-a0c1-7351e2172fe3", label: "Trim static tail", status: "accepted" },
      { id: "a47f1c4d-d3d5-4815-b15a-6f5ca86d45ea", label: "Confirmation cue", status: "accepted" },
    ];
    const historical: EditorialCoverageReview = { ...review, scenes: [{
      ...review.scenes[0], sceneId: "scene:2", start: 10.5, end: 16.5, issues: ["missing-operation"],
      reason: "The planned operations do not resolve this content need.", operationIds: operations.map(op => op.id),
    }] };
    const render = (changes: typeof operations) => renderToStaticMarkup(<EditorialCoverage
      review={historical} appliedChanges={changes} ui={key => editorCoverageUi.it[key] ?? key} />);
    const html = render([...operations, { id: "38fced2e-19dc-4d51-890b-b84bde058ece", label: "First take cue", status: "accepted" }]);
    expect(html).toContain("Modifiche mantenute: Trim static tail · Confirmation cue");
    expect(html).not.toContain("First take cue");
    const rejected = render([operations[0], { ...operations[1], status: "rejected" }]);
    expect(rejected).toContain("Modifiche mantenute: Trim static tail");
    expect(rejected).not.toContain("Confirmation cue");
  });
  it("has complete nonempty UI copy in all 28 supported locales", () => {
    expect(Object.keys(editorCoverageUi)).toHaveLength(28);
    for (const entries of Object.values(editorCoverageUi)) {
      expect(Object.keys(entries)).toEqual(Object.keys(editorCoverageUi.en));
      expect(
        Object.values(entries).every(
          value => typeof value === "string" && value.trim()
        )
      ).toBe(true);
      expect(entries["Content decisions need review: {count}."]).toContain(
        "{count}"
      );
    }
    const html = renderToStaticMarkup(
      <EditorialCoverage
        review={review}
        ui={text => editorCoverageUi.it[text] ?? text}
      />
    );
    expect(html).toContain("Scelte sui contenuti");
    expect(html).toContain("Le operazioni previste non risolvono");
  });
});

describe("source information and references in a decision", () => {
  const asset = { id:"video", kind:"video", duration:10, status:"ready" } as Asset;
  const speech: NonNullable<EditProject["sourceSpeech"]>[number] = {
    assetId:asset.id, segments:[],
    provenance:{ model:"web-audio/digital-silence-v1", recordId:"registered", origin:"standard-edit",
      operation:"transcription", provider:"Local browser", generatedAt:"2026-12-15T00:00:00Z",
      policyVersion:AI_COMPLIANCE_POLICY_VERSION,
      marking:{scheme:AI_PROVENANCE_SCHEME, method:"signed-record+sha256-fingerprint", status:"verified"} },
  };
  const project: EditProject = {
    id:"edit", title:"Source", template:"", status:"draft", platform:"instagram", playhead:0,
    createdAt:"", updatedAt:"", proposedChanges:[], qualitySignals:[], revisions:[], duration:10,
    aspectRatio:"16:9", transcript:[], clips:[0,5].map((start,i)=>({
      id:"c"+i, assetId:asset.id, track:"video", label:"Shot", start,duration:5,inPoint:start,
      outPoint:start+5, color:"#fff", locked:false,
    })), sourceSpeech:[speech],
  };
  const context = buildEditPlanningContext(project,[asset]);
  const rows = context.scenes.map(s=>({sceneId:s.id,decision:"preserve",purpose:"Story",
    reason:"Leave this section intact.",evidence:{speechIds:[],observationIndexes:[]}}));
  const prior = reviewEditorialCoverage(rows, project,context,[]);
  const ui = (s:string)=>editorCoverageUi.it[s]??s;
  const samples = [{assetId:asset.id,input:"stills" as const,times:[1,5,9]}];
  it("reports frames and measured silence once and keeps incomplete citations partial through reload",()=>{
    const result = reviewAppliedEditorialCoverage(prior,project,context,[],[asset],samples);
    const saved=normalizeEditorChatState({messages:[{id:"a",role:"assistant",text:"Edit",status:"partial",
      createdAt:"2026-12-15T00:00:00Z",activity:{kind:"auto-edit",steps:[],editorialCoverage:result}}]});
    const current=saved?.messages[0].activity?.editorialCoverage;
    expect(current?.status).toBe("partial");
    expect(current?.scenes.map(s=>s.sourceFacts)).toEqual([["stills","silence"],["stills","silence"]]);
    expect(current?.scenes.map(s=>s.issues)).toEqual([["missing-evidence"],["missing-evidence"]]);
    expect(preservedSourceScenes(current,context,[{type:"trim"} as EditOperation])).toEqual([]);
    const html=renderToStaticMarkup(<EditorialCoverage review={current} sources={samples} ui={ui}/>);
    for (const word of ["Fotogrammi campionati","Silenzio rilevato","Manca un riferimento"])
      expect(html.split(word)).toHaveLength(2);
    expect(html).not.toContain("non corrisponde");
    expect(html).not.toContain("File originale fornito");
  });
  it("binds times to the half-open source interval and never calls an empty transcript silence",()=>{
    const p={...project,sourceSpeech:[{...speech,provenance:undefined}]};
    const result=reviewAppliedEditorialCoverage(prior,p,context,[],[asset],[{...samples[0],times:[5]}]);
    expect(result.scenes.map(s=>s.sourceFacts)).toEqual([[],["stills"]]);
    const html=renderToStaticMarkup(<EditorialCoverage review={result} ui={ui}/>);
    expect(html).toContain("Non ci sono dati della fonte per questo intervallo");
    expect(html).not.toContain("Silenzio");
    expect(html.split("Fotogrammi campionati")).toHaveLength(2);
    const duplicate=reviewAppliedEditorialCoverage(prior,{...project,sourceSpeech:[speech,speech]},context,[],[asset],samples);
    expect(duplicate.scenes[0].sourceFacts).toEqual(["stills"]);
    const pending = structuredClone(speech);
    pending.provenance!.marking.status="pending";
    expect(reviewAppliedEditorialCoverage(prior,{...project,sourceSpeech:[pending]},context,[],[asset],samples)
      .scenes[0].sourceFacts).toEqual(["stills"]);
  });
  it("does not turn a supplied original into an observation or show an invalid reference as missing",()=>{
    const p={...project,sourceSpeech:[]};
    const invalid=reviewEditorialCoverage(rows.map(row=>({...row,evidence:{speechIds:["wrong"]}})),p,context,[]);
    const result=reviewAppliedEditorialCoverage(invalid,p,context,[],[asset],[{assetId:asset.id,input:"original"}]);
    const html=renderToStaticMarkup(<EditorialCoverage review={result} ui={ui}/>);
    expect(result.scenes[0].issues).toEqual(["missing-evidence","invalid-evidence"]);
    expect(html).toContain("File originale fornito");
    expect(html).toContain("Un riferimento non corrisponde");
    expect(html).not.toContain("Manca un riferimento");
    expect(html).not.toContain("Note di analisi");
    const observed={...context,scenes:context.scenes.map(scene=>({...scene,observations:[{
      clipId:scene.sources[0].clipId,start:scene.start,end:scene.end,
      sourceStart:scene.start,sourceEnd:scene.end,visualEvidence:"Door opens.",audioEvidence:"",confidence:.9,
    }]}))};
    const cited=reviewEditorialCoverage(rows.map(row=>({...row,evidence:{observationIndexes:[0]}})),p,observed,[]);
    const supported=reviewAppliedEditorialCoverage(cited,p,observed,[],[asset],samples);
    expect(supported.status).toBe("accounted");
    expect(supported.scenes[0].sourceFacts).toEqual(["stills","review"]);
    expect(renderToStaticMarkup(<EditorialCoverage review={supported} ui={ui}/>)).toContain("Note di analisi");
  });
  it("keeps historical packet information at plan level and rejects unknown display labels",()=>{
    const html=renderToStaticMarkup(<EditorialCoverage review={prior} sources={samples} ui={ui}/>);
    expect(html.split("Fotogrammi campionati")).toHaveLength(2);
    expect(html).not.toContain("Silenzio");
    expect(html).not.toContain("Non ci sono dati");
    const forged=normalizeEditorialCoverage({...prior,scenes:prior.scenes.map(s=>({...s,sourceFacts:["untrusted"]}))});
    expect(forged?.scenes[0].sourceFacts).toBeUndefined();
    expect(forged?.status).toBe("partial");
    for(const entries of Object.values(editorCoverageUi))
      expect(entries["No dialogue or timed review note is cited."]).not.toBe(entries["A reference does not match the source for this section."]);
  });
});

describe("caption decisions on the saved Auto-edit receipt", () => {
  const skip = "Automatic captions are skipped where existing text cannot be checked.";
  const claims = {
    purpose: "Aggiunti sottotitoli bilingui.",
    reason: "字幕を追加しました。",
  };
  const draft: EditorialCoverageReview = {
    ...review,
    scenes: [
      { ...review.scenes[1], sceneId: "first", start: 0, end: 5, ...claims },
      review.scenes[1],
    ],
  };
  const receipt = (coverage: EditorialCoverageReview, steps: string[] = []): EditorChatMessage => ({
    role: "assistant", id: "saved", createdAt: "2026-12-15T00:00:00Z",
    status: "partial", text: "Partial edit saved.",
    activity: {
      kind: "auto-edit", steps, appliedTypes: ["sound"],
      editorialCoverage: coverage, planSummary: "Added subtitles.",
    },
  });
  const reopen = (message: EditorChatMessage) =>
    normalizeEditorChatState(JSON.parse(JSON.stringify({ messages: [message] })))!.messages[0];

  it("uses the source interval, including preserve decisions with no linked operation", () => {
    const checked = captionReceiptCoverage(draft, [{ start: 0, end: 5 }], [])!;
    const saved = reopen(receipt(checked, [skip]));
    const decisions = savedContentDecisions(saved)!;
    expect(decisions.scenes[0].captionHold).toBe("layout");
    expect(decisions.scenes[1].captionHold).toBeUndefined();
    expect(decisions.scenes[0].speechIds).toEqual(draft.scenes[0].speechIds);
    expect(decisions.scenes[0].reason).toBe(claims.reason);
    expect(decisions.status).toBe("partial");
    const html = renderToStaticMarkup(<EditorialCoverage review={decisions} ui={key => key} />);
    expect(html).toContain(skip);
    expect(html).toContain("Dialogue · 1");
    expect(html).not.toContain(claims.purpose);
    expect(html).not.toContain(claims.reason);
    expect(html).toContain(draft.scenes[1].reason);
    expect(savedAutoEditPlan(saved, key => key)).toBeUndefined();
    expect(draft.scenes[0].captionHold).toBeUndefined();
  });

  it("keeps a rejected operation's hold local and distinct from uncertain layout", () => {
    const checked = captionReceiptCoverage(draft, [], [{ start: 4, end: 5 }])!;
    const saved = reopen(receipt(checked));
    saved.activity!.appliedTypes = ["caption", "sound"];
    const html = renderToStaticMarkup(<EditorialCoverage review={savedContentDecisions(saved)} ui={key => key} />);
    expect(html).not.toContain(skip);
    expect(html).not.toContain(claims.reason);
    expect(html).toContain(draft.scenes[1].reason);
    expect(savedContentDecisions(saved)?.scenes.map(s => s.captionHold)).toEqual(["omitted", undefined]);
  });

  it("recognizes legacy skip receipts in all 28 saved languages after the app language changes", () => {
    expect(Object.keys(editorReceiptUi)).toHaveLength(28);
    for (const locale of Object.values(editorReceiptUi) as Record<string, string>[]) {
      const saved = reopen(receipt(draft, [locale[skip]]));
      const html = renderToStaticMarkup(<EditorialCoverage review={savedContentDecisions(saved)} ui={key => key} />);
      expect(html).not.toContain(claims.reason);
      expect(html).not.toContain(claims.purpose);
      expect(html.split(skip)).toHaveLength(2);
      expect(savedAutoEditPlan(saved, key => key)).toBeUndefined();
    }
  });

  it("keeps unaffected plans, estimates and unrelated user wording intact", () => {
    const ordinary = receipt(draft, ["An unrelated step"]);
    const estimated = { ...receipt(draft, [skip]), status: "ready" as const };
    const user = { ...receipt(draft, [skip]), role: "user" as const };
    for (const message of [ordinary, estimated, user]) {
      expect(savedContentDecisions(message)).toBe(draft);
      expect(savedAutoEditPlan(message, key => key)).toContain("Edit plan: Added subtitles.");
    }
    expect(captionReceiptCoverage(draft, [], [])).toBe(draft);
  });
});
