import type { MouseEvent } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter, type Location } from "react-router-dom";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { createInstance } from "i18next";
import { initReactI18next } from "react-i18next";
import { INTERFACE_LANGUAGE_CODES } from "@contracts/interface-language";
import type { ComparisonOutcome } from "@contracts/editorial-experiments";
import { loadUiLocale } from "@/lib/i18n/load-ui-locale";
import { uiLocales } from "@/lib/i18n/locales/ui";
import { comparisonUi } from "@/lib/i18n/locales/ui-post-comparison";
import { PostComparison } from "./PostComparison";
import { ExperimentNote } from "./ExperimentNote";
import {
  ComparisonSession,
  createComparisonSession,
  useComparisonLinks,
  useComparisonResult,
} from "./comparison-handoff";

beforeAll(async () => {
  await createInstance()
    .use(initReactI18next)
    .init({
      lng: "en",
      resources: { en: { ui: {} } },
      defaultNS: "ui",
      keySeparator: false,
      nsSeparator: false,
      interpolation: { escapeValue: false },
    });
});

const result: ComparisonOutcome = {
  platform: "instagram",
  age: 168,
  reach: "higher",
  nonFollowers: "higher",
  shares: "lower",
  earlierWeak: { reach: "lower", shares: "higher" },
};

const linkTo = (page: string, ticket = "local"): Location => ({
  pathname: "/dashboard/" + page,
  search: "?experiment=payoff",
  hash: "",
  key: "test",
  state: { comparisonTicket: ticket },
});

function renderCoach(
  session = createComparisonSession(),
  entry = linkTo("coaching")
) {
  return renderToStaticMarkup(
    <MemoryRouter initialEntries={[entry]}>
      <ComparisonSession.Provider value={session}>
        <PostComparison coach />
      </ComparisonSession.Provider>
    </MemoryRouter>
  );
}

describe("workspace-local comparison handoff", () => {
  it("explains the hypothesis in an empty account and accepts no URL outcome", () => {
    const html = renderCoach(createComparisonSession(), {
      ...linkTo("coaching"),
      search: "?experiment=opening&shares=higher&reach=higher",
    });
    expect(html).toContain("Test a new opening. Keep the ending.");
    expect(html).toContain("Hypothesis only.");
    expect(html).toContain("Compare Reach with the median after 24 h.");
    expect(html).not.toContain("Above median");
  });

  it("takes a comparison through Coach to the selected next test without leaking rows into links", () => {
    const session = createComparisonSession();
    const receive = vi.fn();
    function Links() {
      const links = useComparisonLinks();
      receive(links("/dashboard/coaching?experiment=payoff", result));
      return null;
    }
    renderToStaticMarkup(
      <MemoryRouter>
        <ComparisonSession.Provider value={session}>
          <Links />
        </ComparisonSession.Provider>
      </MemoryRouter>
    );
    const link = receive.mock.calls[0][0] as ReturnType<
      ReturnType<typeof useComparisonLinks>
    >;
    expect(link.to).toBe("/dashboard/coaching?experiment=payoff");
    expect(Object.keys(link.state!)).toEqual(["comparisonTicket"]);
    const route = linkTo("coaching", link.state!.comparisonTicket);
    link.onClick({ button: 0, metaKey: true } as MouseEvent<HTMLAnchorElement>);
    expect(session.read(route)).toBeUndefined();
    link.onClick({ button: 0 } as MouseEvent<HTMLAnchorElement>);
    session.visit(route);
    const coach = renderCoach(session, route);
    expect(coach).toContain("Test a new ending. Keep the opening.");
    expect(coach).toContain("Organic post");
    expect(coach).toContain("Earlier result below median");
    expect(coach).toContain(
      "Compare Shares per 1,000 reached with the median after 168 h."
    );
    expect(coach).toContain("/dashboard/analyze?experiment=payoff");
    expect(coach).not.toContain("<table");
    const received = session.read(route)!;
    session.send("next", "/dashboard/analyze?experiment=payoff", received);
    const destination = linkTo("analyze", "next");
    session.visit(destination);
    function Preview({ platform }: { platform: string }) {
      const outcome = useComparisonResult("payoff", platform, "reportA");
      return (
        <ExperimentNote
          experiment="payoff"
          disabled={false}
          outcome={outcome}
        />
      );
    }
    const preview = (platform: string) =>
      renderToStaticMarkup(
        <MemoryRouter initialEntries={[destination]}>
          <ComparisonSession.Provider value={session}>
            <Preview platform={platform} />
          </ComparisonSession.Provider>
        </MemoryRouter>
      );
    expect(preview("instagram")).toContain("Earlier result below median");
    expect(preview("tiktok")).toContain("Hypothesis only");
    session.bind(destination, "reportA");
    expect(session.read(destination, "reportA")).toEqual(result);
    expect(session.read(destination, "reportB")).toBeUndefined();
    session.clear();
    expect(preview("instagram")).toContain("Hypothesis only");
  });

  it("keeps the Coach checkbox choice on refresh only for its active handoff", () => {
    const session = createComparisonSession();
    const route = linkTo("coaching");
    const destination = route.pathname + route.search;
    session.send("local", destination, result);
    session.setIncluded(route, false);
    session.visit(route);
    session.setIncluded(linkTo("coaching", "stale"), true);
    expect(renderCoach(session)).toContain("Hypothesis only");
    expect(renderCoach(session)).not.toContain("Above median");
    expect(session.included(route)).toBe(false);
    session.setIncluded(route, true);
    expect(renderCoach(session)).toContain("Above median");
    session.setIncluded(route, false);
    session.send("next", destination, result);
    expect(renderCoach(session, linkTo("coaching", "next"))).toContain("Above median");
    expect(renderCoach(session, route)).toContain("Hypothesis only");
    session.clear();
    expect(session.included(route)).toBe(true);
    expect(session.read(route)).toBeUndefined();
  });

  it("keeps a replacement only in the same Coach entry, then forgets it on leave", () => {
    const session = createComparisonSession();
    const route = linkTo("coaching");
    const replacement = { ...result, shares: "higher" as const };
    session.send("local", route.pathname + route.search, result);
    session.selectInCoach(route, replacement, false);
    session.visit(route);
    expect(renderCoach(session)).toContain("Test a new opening");
    expect(renderCoach(session)).toContain("Hypothesis only");
    expect(renderCoach(session)).not.toContain("Earlier result below median");
    session.setIncluded({ ...route, key: "another" }, true);
    expect(session.included(route)).toBe(false);
    session.setIncluded(route, true);
    expect(renderCoach(session)).toContain("Earlier result below median");
    expect(session.read(linkTo("coaching", "other"))).toBeUndefined();
    expect(session.read({ ...route, key: "another" })).toBeUndefined();
    expect(session.read(linkTo("script"))).toBeUndefined();
    session.visit({ ...route, key: "another" });
    expect(session.read(route)).toBeUndefined();
    expect(session.coachExperiment(route)).toBeUndefined();

    const direct = { ...route, search: "", state: null };
    session.selectInCoach(direct, replacement, true);
    expect(renderCoach(session, direct)).toContain("Earlier result below median");
    expect(renderCoach(createComparisonSession(), direct)).not.toContain(
      "Earlier result below median"
    );
    session.send("next", "/dashboard/script?experiment=opening");
    expect(session.read(direct)).toBeUndefined();
    session.selectInCoach(linkTo("script"), replacement, true);
    expect(session.read(linkTo("script"))).toBeUndefined();
  });

  it("drops the result on opt-out, stale routes, account change, new tab and reload", () => {
    const session = createComparisonSession();
    const destination = "/dashboard/coaching?experiment=payoff";
    session.send("local", destination, result);
    expect(renderCoach(session)).toContain("Above median");
    expect(renderCoach()).toContain("Hypothesis only");
    expect(renderCoach(session, linkTo("coaching", "stale"))).toContain(
      "Hypothesis only"
    );
    expect(
      session.read({
        ...linkTo("coaching"),
        search: "?experiment=payoff&project=other",
      })
    ).toBeUndefined();
    session.visit(linkTo("edit"));
    expect(renderCoach(session)).toContain("Hypothesis only");
    session.send("local", destination, result);
    session.send("local", destination, undefined);
    expect(renderCoach(session)).toContain("Hypothesis only");
  });

  it("keeps lazy and static comparison copy in sync for every interface language", async () => {
    for (const code of INTERFACE_LANGUAGE_CODES) {
      if (code === "en") continue;
      const lazy = await loadUiLocale(code);
      for (const [key, value] of Object.entries(comparisonUi(code))) {
        expect(value?.trim(), code + " " + key).toBeTruthy();
        expect(lazy[key], code + " " + key).toBe(value);
        expect(uiLocales[code][key], code + " " + key).toBe(value);
        const variables = (text: string) =>
          (text.match(/{{\w+}}/g) || []).sort();
        expect(variables(value)).toEqual(variables(key));
      }
    }
  }, 30000);
});
