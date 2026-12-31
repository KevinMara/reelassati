import { describe, expect, it } from "vitest";
import { captureEditStyle } from "@contracts/edit-style-template";
import { getCaptionPreset } from "@contracts/editor-presets";
import { INTERFACE_LANGUAGE_CODES } from "@contracts/interface-language";
import type { EditOperation, EditProject } from "@contracts/workspace";
import { prepareStyleCaptions } from "./style-caption-transfer";
import { captionAssEvents } from "./caption-rendering";
import { renderFontIds } from "./editor-fonts";
import { createAutonomousPlanCache } from "./autonomous-plan-cache";
import { autonomousResultReceipt, persistedAutonomousReceipt } from "./autonomous-result-receipt";
import { loadUiLocale } from "./i18n/load-ui-locale";
import { uiLocales } from "./i18n/locales/ui";

const recording: EditProject = {
  id: "speaker", title: "Speaker", duration: 7, aspectRatio: "9:16", frameRate: 30,
  createdAt: "", updatedAt: "", status: "editing", platform: "instagram", template: "blank",
  playhead: 0, proposedChanges: [], qualitySignals: [], revisions: [],
  captionStyle: "classic",
  captionAppearance: { fontId: "notosansdevanagari-semibold", size: 5.4, margin: 14, maxCharacters: 56, position: "top", wrap: "phrase-v1", outline: 0.14 },
  transcript: [{ id: "voice", sourceClipId: "speaker", text: "सीखिए और आगे बढ़िए।", start: 0, end: 3,
    words: [{text:"सीखिए",start:0,end:0.6},{text:"और",start:0.7,end:0.9},{text:"आगे",start:1,end:1.6},{text:"बढ़िए।", start:1.8,end:3}] }],
  clips: [{ id: "speaker", track: "video", assetId: "day", label: "Interview", color: "#222222",
    locked: false, start: 0, duration: 7, inPoint: 0, outPoint: 7, fit: "contain" }],
};
function destination(): EditProject {
  const profile=captureEditStyle({...recording, aspectRatio:"16:9", captionAppearance:{
    fontId:"roboto-bold", size:6.1, margin:22, color:"#FAECBC", position:"bottom", outline:0.14,
  },transcript:[{id:"old",text:"A different film",start:0,end:2}]});
  return structuredClone({...recording,editStyleTemplate:{id:"base",name:"Original",source:"edit",profile}});
}

const caption: EditOperation = { id:"new",type:"caption",start:4,end:6,label:"Quote",reason:"Words",targetClipIds:["speaker"],confidence:1,intensity:"light",status:"proposed",parameters:{text:"कब?"} };
const changes={changes:[],omitted:[],warnings:[]};

describe("automatic cross-language caption transfer",()=>{
  it("preserves the new destination, measured words and placement while moving the palette",()=>{
    const source=destination(), before=structuredClone(source);
    expect(()=>captionAssEvents(source.transcript,"classic",7,{fontId:"roboto-bold"})).toThrow(/characters/);
    const {project,adjustment}=prepareStyleCaptions(source,"");
    expect(adjustment).toBe("adapted");
    expect(project.captionAppearance).toMatchObject({...recording.captionAppearance,color:"#FAECBC"});
    expect(project.transcript).toBe(source.transcript);
    expect(renderFontIds(project)).toEqual(["notosansdevanagari-semibold"]);
    expect(captionAssEvents(project.transcript,project.captionStyle,project.duration,project.captionAppearance)).toContain("सीखिए");
    expect(source).toEqual(before);
    expect(prepareStyleCaptions(project,"").project).toEqual(project);
  });
  it("keeps a compatible requested Style exact",()=>{
    const target=destination();
    target.transcript=[{id:"english",text:"It works.",start:0,end:3}];
    const {project,adjustment}=prepareStyleCaptions(target,"Fai tu");
    expect(adjustment).toBeUndefined();
    expect(project.captionAppearance).toEqual(target.editStyleTemplate!.profile.captionTreatment!.appearance);
    expect(renderFontIds(project)).toEqual(["roboto-bold"]);
  });
  it("checks new words after a quote without applying the donor to the cache",()=>{
    const empty=destination();
    empty.transcript=[];empty.captionAppearance=undefined;
    expect(prepareStyleCaptions(empty,"").project).toBe(empty);
    const cache=createAutonomousPlanCache();
    cache.write("match",empty,{changes:[caption],summary:"Donor font",provenance:{} as never});
    const {working,result}=cache.read("match")!;
    const transfer=prepareStyleCaptions(working,"",[],result.changes);
    expect(transfer.adjustment).toBe("adapted");
    expect(getCaptionPreset(transfer.project.captionStyle,transfer.project.captionAppearance).fontId).toBe("notosansdevanagari-semibold");
    expect(cache.read("match")?.working).toEqual(empty);
    expect(prepareStyleCaptions(empty,"",["day"],[caption]).project).toBe(empty);
  });
  it("leaves specific requests, excluded examples, unknown layouts and references alone",()=>{
    const target=destination();
    for(const direction of ["Only color","Keep the captions","Solo colore","Lascia i sottotitoli"])
      expect(prepareStyleCaptions(target,direction)).toEqual({project:target});
    expect(prepareStyleCaptions(target,"",["day"]).project).toBe(target);
    const reference={...target,referenceStyleBrief:"Use the supplied example"};
    expect(prepareStyleCaptions(reference,"").project).toBe(reference);
    target.editStyleTemplate!.profile.disabledTreatments=["captions"];
    expect(prepareStyleCaptions(target,"").project).toBe(target);
  });
  it("preserves a named manual face and declines unsupported runs or unsafe reflow",()=>{
    for(const text of ["山です","आज\nकल\nफिर\nएक\nदो\nतीन\nचार\nपाँच\nछह"]){
      const target=destination();
      target.transcript=[{id:"quote",text,start:0,end:3}];
      const result=prepareStyleCaptions(target,"");
      expect(result.adjustment).toBe("held");
      expect(result.project).toBe(target);
    }
    const target=destination();target.captionAppearance={fontId:"montserrat-black"};
    const r=prepareStyleCaptions(target,"");
    expect(r.adjustment).toBe("held");
    expect(r.project).toBe(target);
  });
  it("does not claim the requested typeface on a partial or empty result",()=>{
    for(const reason of ["adapted","held"] as const){
      const result=autonomousResultReceipt("Using the requested font",[],changes,x=>x,undefined,undefined,reason);
      expect(result.planSummary).toBe("");
      expect(result.summary).toBe("No changes made");
      expect(result.status).toBe("partial");
      const message={role:"assistant" as const,id:"msg",createdAt:"2026-12-24T11:00:00Z",status:result.status,text:result.summary,
        activity:{kind:"auto-edit" as const,notices:result.details,appliedTypes:[],steps:[]}};
      const p=destination();p.editorChat={messages:[message],mode:"ask",maxCredits:200};
      expect(persistedAutonomousReceipt(message,p,x=>x)).toBe("No changes made");
    }
  });
  it.each(INTERFACE_LANGUAGE_CODES)("localizes the saved receipt and quote in %s",async code=>{
    const lazy=await loadUiLocale(code);
    for(const state of ["adapted","held"] as const){
      const result=autonomousResultReceipt("Font applied",[{type:"caption"}],changes,x=>x,undefined,undefined,state);
      expect(result.status).toBe(state==="held"?"partial":"completed");
      expect(result.planSummary).toBe("");
      const [notice]=result.details;
      const rendered=lazy[notice]||notice;
      expect(rendered).toBe(uiLocales[code]?.[notice]||notice);
      if(code!=="en")expect(rendered).not.toBe(notice);
    }
  });
});
