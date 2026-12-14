import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, expect, it, vi } from "vitest";
import { pairedRoutes } from "@/lib/paired-routes";
import { exportRecoveryUi } from "@/lib/i18n/locales/ui-export-recovery";
import { RouteLoadBoundary } from "./RouteLoadBoundary";

vi.mock("@/lib/i18n/ui", () => ({
  useUiText: () => (key: string) => exportRecoveryUi.it[key] ?? key,
}));
afterEach(() => vi.unstubAllGlobals());

it("keeps the first working Coach module through a release without mounting it", async () => {
  const component = vi.fn();
  const module = { default: component };
  const load = vi.fn(async () => module);
  const routes = pairedRoutes(async () => "analytics", load);
  expect(load).not.toHaveBeenCalled();
  await expect(routes.loadPrimary()).resolves.toBe("analytics");
  load.mockRejectedValue(new Error("Removed old hash"));
  await expect(routes.loadCompanion()).resolves.toBe(module);
  expect(load).toHaveBeenCalledOnce();
  expect(component).not.toHaveBeenCalled();
});

it("never waits for Coach to open Analytics and coalesces concurrent visits", async () => {
  let complete!: (value: string) => void;
  const loader = vi.fn(
    () =>
      new Promise<string>(resolve => {
        complete = resolve;
      })
  );
  const routes = pairedRoutes(async () => "overview", loader);
  await expect(routes.loadPrimary()).resolves.toBe("overview");
  const coach = routes.loadCompanion();
  complete("ready");
  await expect(coach).resolves.toBe("ready");
  expect(loader).toHaveBeenCalledOnce();
});

it("does not cache a speculative failure or eagerly request charts on a direct Coach visit", async () => {
  const primary = vi.fn(async () => "overview");
  const secondary = vi
    .fn(async () => "recovered")
    .mockRejectedValueOnce(new Error("Offline"));
  const pair = pairedRoutes(primary, secondary);
  await pair.loadPrimary();
  await expect(pair.loadCompanion()).resolves.toBe("recovered");
  expect(secondary).toHaveBeenCalledTimes(2);
  primary.mockClear();
  await pairedRoutes(primary, secondary).loadCompanion();
  expect(primary).not.toHaveBeenCalled();
});

const missing = new TypeError(
  "Failed to fetch dynamically imported module: https://example.test/assets/Coach-old.js"
);

function failed(route: string, error: Error, current = route) {
  const location = {
    href: "https://example.test/?lang=it#" + current + "#results",
    hash: "#" + current + "#results",
    reload: vi.fn(),
  };
  vi.stubGlobal("window", { location });
  const shell = new RouteLoadBoundary({ route, children: "Overview" });
  shell.state = {
    ...shell.state,
    ...RouteLoadBoundary.getDerivedStateFromError(error),
  };
  const html = renderToStaticMarkup(<>{shell.render()}</>);
  expect(location.reload).not.toHaveBeenCalled();
  return { html, shell };
}

it("offers an explicit unsaved-work-safe new tab for either failed report, with the original URL intact", () => {
  for (const section of ["analytics", "coaching"]) {
    const route = "/dashboard/" + section + "?week=2&brand=a%2Fb";
    const { html, shell } = failed(route, missing);
    expect(html).toContain('target="_blank"');
    expect(html).toContain('rel="noopener noreferrer"');
    expect(html).toContain(
      'href="https://example.test/?lang=it#' +
        route.replace("&", "&amp;") +
        '#results"'
    );
    expect(html).toContain("Riprova in una nuova scheda");
    expect(html).not.toContain("Coach-old.js");
    const next = RouteLoadBoundary.getDerivedStateFromProps(
      { route: "/dashboard", children: "Overview" },
      shell.state
    );
    expect(next?.failed).toBe(false);
    expect(next?.freshTab).toBe(false);
  }
  expect(Object.keys(exportRecoveryUi)).toHaveLength(28);
  for (const row of Object.values(exportRecoveryUi))
    expect(row["Try in a new tab"]?.trim()).toBeTruthy();
});

it("does not repeat jobs, move to a new route or classify render errors as stale chunks", () => {
  for (const route of [
    "/dashboard/editor?asset=x",
    "/dashboard/coaching/edit",
    "/auth/oauth-success",
    "/dashboard/billing",
  ]) {
    const { html } = failed(route, missing);
    expect(html).not.toContain('target="_blank"');
    expect(html).toContain("<button");
  }
  expect(
    failed("/dashboard/coaching", new Error("Render error")).html
  ).toContain("<button");
  expect(
    failed("/dashboard/coaching", missing, "/dashboard/editor?asset=x").html
  ).toContain("<button");
});
