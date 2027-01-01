import { readFileSync } from "node:fs";
import ts from "typescript";
import { describe, expect, it } from "vitest";
import { publicationLabelLanguage } from "../contracts/publication-options";

function source(relativePath: string): string {
  return readFileSync(new URL(relativePath, import.meta.url), "utf8");
}

function interviewRedirect(dashboard: string) {
  const file = ts.createSourceFile("Dashboard.tsx", dashboard, ts.ScriptTarget.Latest, false, ts.ScriptKind.TSX);
  type Tag = ts.JsxSelfClosingElement | ts.JsxOpeningElement;
  const attr = (tag: Tag, name: string) => tag.attributes.properties.find(
    (item): item is ts.JsxAttribute => ts.isJsxAttribute(item) && item.name.getText(file) === name
  );
  const value = (tag: Tag, name: string) => {
    const prop = attr(tag, name);
    if (!prop) return undefined;
    if (!prop.initializer) return true;
    const expression = ts.isJsxExpression(prop.initializer) ? prop.initializer.expression : prop.initializer;
    if (expression && ts.isStringLiteral(expression)) return expression.text;
    return expression?.kind === ts.SyntaxKind.TrueKeyword;
  };
  function find(node: ts.Node): Tag | undefined {
    if ((ts.isJsxSelfClosingElement(node) || ts.isJsxOpeningElement(node)) &&
        node.tagName.getText(file) === "Route" && value(node, "path") === "/interview") {
      const element = attr(node, "element")?.initializer;
      const child = element && ts.isJsxExpression(element) && element.expression;
      if (child && ts.isJsxSelfClosingElement(child)) return child;
      if (child && ts.isJsxElement(child)) return child.openingElement;
    }
    return ts.forEachChild(node, find);
  }
  const redirect = find(file);
  return redirect && { component: redirect.tagName.getText(file), to: value(redirect, "to"), replace: value(redirect, "replace") };
}

describe("protected product and compliance invariants", () => {
  it("keeps the approved continuous entry-transition timing", () => {
    const entry = source("./components/entry/EntryAnimation.tsx");
    expect(entry).toContain("const BACKDROP_FADE_START_MS = 620;");
    expect(entry).toContain("const BACKDROP_FADE_DURATION_MS = 620;");
    expect(entry).toContain("const LOCKUP_FADE_START_MS = 940;");
    expect(entry).toContain("const LOCKUP_FADE_DURATION_MS = 360;");
    expect(entry).toContain('{ name: "bottom", delay: 0.08 }');
    expect(entry).toContain('{ name: "middle", delay: 0.16 }');
    expect(entry).toContain('{ name: "top", delay: 0.24 }');
    expect(entry).toContain("delay: 0.4 + index * 0.048");
  });

  it("locks the requested Studio navigation order and groups", () => {
    const dashboard = source("./pages/Dashboard.tsx");
    const navBlock = dashboard.slice(
      dashboard.indexOf("const navItems:"),
      dashboard.indexOf("  return (", dashboard.indexOf("const navItems:"))
    );
    const destinations = Array.from(navBlock.matchAll(/to: "([^"]+)"/g)).map(
      match => match[1]
    );
    expect(destinations).toEqual([
      "/dashboard",
      "/dashboard/script",
      "/dashboard/edit",
      "/dashboard/analyze",
      "/dashboard/publish",
      "/dashboard/analytics",
      "/dashboard/library",
      "/dashboard/styles",
      "/dashboard/clients",
      "/dashboard/calendar",
      "/dashboard/coaching",
      "/dashboard/social",
      "/dashboard/referral",
      "/dashboard/billing",
      "/dashboard/feedback",
      "/dashboard/settings",
      "/dashboard/status",
    ]);
    const navEntries = navBlock.slice(navBlock.indexOf("> = ["));
    expect((navEntries.match(/separator: true/g) || []).length).toBe(4);
    expect(navEntries).toContain(
      '{ separator: true, label: "", compact: true }'
    );
    expect(navEntries).toContain('{ group: "create" }');
    expect(dashboard).toMatch(/label=(?:"Video"|\{ui\("Video"\)\})/);
    expect(dashboard).toContain('to="/dashboard/video"');
    expect(dashboard).toContain('ui("Images")');
    expect(dashboard).toContain('to="/dashboard/image"');
    expect(dashboard).toMatch(/label=(?:"Audio"|\{ui\("Audio"\)\})/);
    expect(dashboard).toContain('to="/dashboard/voice"');
    expect(interviewRedirect(dashboard)).toEqual({
      component: "Navigate", to: "/dashboard/script?mode=interview", replace: true,
    });
  });

  it("keeps drag-and-drop coverage beside every Studio file picker", () => {
    const files = [
      "./pages/dashboard/VoiceNotes.tsx",
      "./pages/dashboard/VideoAnalyzer.tsx",
      "./pages/dashboard/ContentLibrary.tsx",
      "./pages/dashboard/EditorPage.tsx",
    ].map(source);
    const fileInputs = files.reduce(
      (count, text) => count + (text.match(/type="file"/g) || []).length,
      0
    );
    const dropZones = files.reduce(
      (count, text) => count + (text.match(/useFileDropZone\(/g) || []).length,
      0
    );
    expect(fileInputs).toBe(5);
    expect(dropZones).toBeGreaterThanOrEqual(fileInputs);
    for (const text of files) expect(text).toContain("useFileDropZone(");
  });

  it("keeps audience language independent with the requested English default", () => {
    const publisher = source("./pages/dashboard/PublisherPage.tsx");
    expect(publicationLabelLanguage()).toBe("en");
    expect(publicationLabelLanguage(null)).toBe("en");
    expect(publicationLabelLanguage({disclosureLanguage:"en"})).toBe("en");
    expect(publicationLabelLanguage({disclosureLanguage:"it"})).toBe("it");
    expect(publisher).toMatch(/useState<DisclosureLanguage>\(\s*publicationLabelLanguage\(initialDraft\?\.complianceReview\)/);
    expect(publisher).toContain('setDisclosureLanguage("en")');
    expect(publisher).toContain("setDisclosureLanguage(publicationLabelLanguage(post.complianceReview))");
    expect(publisher).toContain('id="publisher-language"');
    expect(publisher).not.toContain("TriStateQuestion");
    expect(publisher).not.toContain(
      'workspace.profile.language === "it" ? "it" : "en"'
    );
  });
});
