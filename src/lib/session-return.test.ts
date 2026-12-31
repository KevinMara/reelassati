import { describe, expect, it, afterEach, vi } from "vitest";
import { createEmptyWorkspace } from "@contracts/workspace";
import { consumeAuthNext, rememberAuthNext, resolveSavedProject, studioSignIn } from "./auth-next";
import { samePendingSnapshot } from "./workspace-save-reconcile";

const id = "project-auto-short-" + "7".repeat(40);
const email = "fixture@example.invalid";
const workspace = { profile: { email }, projects: [{ id }] };

afterEach(() => vi.unstubAllGlobals());

describe("safe project return after an interrupted sign-in", () => {
  it.each(["password", "oauth"])("resolves only the saved project after %s", method => {
    const values = new Map<string, string>();
    vi.stubGlobal("sessionStorage", {
      getItem: (key:string) => values.get(key),
      setItem: (key:string, value:string) => values.set(key, value),
      removeItem: (key:string) => values.delete(key),
    });
    const target = studioSignIn("/dashboard/edit",
      "?project=" + id + "&asset=other&autoEdit=1&optimize=1&panel=styles",false);
    const next = new URL(target,"https://example.invalid").searchParams.get("next");
    expect(new URL(target,"https://example.invalid").pathname).toBe("/auth/login");
    expect(next).toBe("/dashboard/reopen-project?project=" + id);
    rememberAuthNext(next);
    const result = new URL(consumeAuthNext(method==="password" ? next : null),"https://example.invalid");
    expect(resolveSavedProject(result.pathname,result.search,email,workspace))
      .toBe("/dashboard/edit?project=" + id);
    expect(consumeAuthNext()).toBe("/dashboard");
  });

  it("discards missing, foreign, malformed and ambiguous project locators", () => {
    const route = "/dashboard/reopen-project";
    const query = "?project=" + id;
    expect(resolveSavedProject(route,query,"elsewhere@example.invalid",workspace)).toBe("/dashboard");
    expect(resolveSavedProject(route,query,email,{...workspace,projects:[]})).toBe("/dashboard");
    for (const search of ["", "?project=x", "?project=project-%2Fnext",
      query + "&project=" + id, "?project=project-"+ "x".repeat(121)]) {
      expect(resolveSavedProject(route,search,email,workspace)).toBe("/dashboard");
    }
    expect(resolveSavedProject(route,query+"&asset=ignore&optimize=1",email,workspace))
      .toBe("/dashboard/edit?project="+id);
    expect(resolveSavedProject("/dashboard/edit",query,email,workspace)).toBeUndefined();
  });

  it("does not restore the editor on intentional exit or reinterpret another route", () => {
    expect(studioSignIn("/dashboard/edit","?project="+id,true)).toBe("/auth/login?next=%2Fdashboard");
    expect(studioSignIn("/dashboard/voice","?project="+id,false)).toBe("/auth/login");
  });

  it("reopens a saved Analyzer project by UUID without replaying Optimize or Auto-edit", () => {
    const uuid = "abdf812e-ad0d-4c79-8f39-e846b5b12345";
    const saved = { ...workspace, projects: [{ id: uuid }] };
    const back = "/dashboard/reopen-project";
    const search = "?project=" + uuid;
    const target = studioSignIn("/dashboard/edit", search + "&optimize=1&autoEdit=1", false);
    expect(new URL(target,"https://example.invalid").searchParams.get("next")).toBe(back + search);
    expect(resolveSavedProject(back,search,email,saved)).toBe("/dashboard/edit" + search);
    expect(resolveSavedProject(back,search,email,workspace)).toBe("/dashboard");
    expect(resolveSavedProject(back,search,"other@elsewhere.test",saved)).toBe("/dashboard");
    for (const bad of [uuid.toUpperCase(), uuid.slice(0,-1), uuid + "f", uuid + "%23edit", uuid + "&project=" + id]) {
      expect(studioSignIn("/dashboard/edit","?project="+bad,false)).toBe("/auth/login?next=%2Fdashboard%2Fedit");
    }
  });
});

it("does not write a second time for the identical recovered workspace or suppress later edits", () => {
  const prior=createEmptyWorkspace(email);
  expect(samePendingSnapshot({...prior,updatedAt:"now",revision:2},prior)).toBe(true);
  expect(samePendingSnapshot({...prior,projects:[...prior.projects]},prior)).toBe(false);
  expect(samePendingSnapshot({...prior,profile:{...prior.profile,name:"changed"}},prior)).toBe(false);
});
