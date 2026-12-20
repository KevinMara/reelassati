import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, expect, it, vi } from "vitest";
import { pairedRoutes } from "@/lib/paired-routes";
import { exportRecoveryUi } from "@/lib/i18n/locales/ui-export-recovery";
import { RouteLoadBoundary } from "./RouteLoadBoundary";
import {
  loadEditorModule, recoverSavedEditorEntry, savedEditorTab, watchSavedEditorEntry,
} from "@/lib/editor-entry";
import { resolveSavedProject } from "@/lib/auth-next";

vi.mock("@/lib/i18n/ui", () => ({
  useUiText: () => (key: string) => exportRecoveryUi.it[key] ?? key,
}));
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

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

const origin = "https://example.test";
const owner = "owner@example.test";
const id = "project-abc";
const route = "/dashboard/edit?project=" + id;
const asset = origin + "/assets/EditorPage-A1b2c3_d.js";
const moduleError = (url = asset) =>
  new TypeError("Failed to fetch dynamically imported module: " + url);

function freshEntry(current = route, type = "navigate", source = origin + "/") {
  vi.useFakeTimers();
  const reload = vi.fn();
  const location = Object.assign(new URL(origin + "/#" + current), { reload });
  const tab = Object.assign(new EventTarget(), {
    location, navigator: { onLine: true }, setTimeout, clearTimeout,
    performance: { getEntriesByType: () => [{ type, name: source }] },
  });
  vi.stubGlobal("window", tab);
  watchSavedEditorEntry();
  const preload = (payload: unknown) =>
    tab.dispatchEvent(Object.assign(new Event("vite:preloadError"), { payload }));
  const fail = (error: Error, path = current, email = owner,
                projects: { id: string }[] | null = [{ id }]) => {
    const boundary = new RouteLoadBoundary({
      route: path, children: "Editor",
      onModuleError: cause => recoverSavedEditorEntry(cause, path, email,
        projects && { profile: { email: owner }, projects } || undefined),
    });
    boundary.state = { ...boundary.state, ...RouteLoadBoundary.getDerivedStateFromError(error) };
    const html = renderToStaticMarkup(<>{boundary.render()}</>);
    expect(html).toContain('role="alert"');
    expect(html).toContain('<button type="button"');
    expect(html).toContain("focus-visible:outline");
    expect(html).not.toMatch(/target="_blank"|project-abc|EditorPage-|example.test/);
    boundary.componentDidCatch(error);
  };
  return { tab, reload, fail, preload };
}

it("recovers a clean, owned editor link once, after commit, keeping the project URL", () => {
  for (const source of [origin + "/", origin + route, origin + "/#" + route]) {
    const { tab, reload, fail, preload } = freshEntry(route, "navigate", source);
    const error = moduleError();
    preload(error);
    expect(reload).not.toHaveBeenCalled();
    fail(error);
    fail(error);
    expect(reload).toHaveBeenCalledOnce();
    expect(tab.location.href).toBe(origin + "/#" + route);
    expect(vi.getTimerCount()).toBe(0);
  }
  for (const type of ["reload", "back_forward", "prerender"]) {
    const { reload, fail, preload } = freshEntry(route, type);
    const error = moduleError();
    preload(error);
    fail(error);
    expect(reload).not.toHaveBeenCalled();
  }
});

it("leaves interaction, in-app history, route changes and slow loads to explicit Refresh", () => {
  for (const event of ["pointerdown", "click", "keydown", "input", "change", "submit",
    "drop", "popstate", "hashchange", "pagehide", "timeout", "offline", "changed"]) {
    const { tab, reload, fail, preload } = freshEntry();
    const error = moduleError();
    preload(error);
    if (event === "timeout") vi.advanceTimersByTime(30_001);
    else if (event === "offline") tab.navigator.onLine = false;
    else if (event === "changed") tab.location.hash = route + "&asset=other";
    else tab.dispatchEvent(new Event(event));
    fail(error);
    expect(reload, event).not.toHaveBeenCalled();
  }
});

it("never replays an action, callback, foreign project, unknown workspace or mixed URL", () => {
  const cases = [route + "&project=" + id, route + "&asset=x", route + "&optimize=1",
    route + "&panel=styles", route + "#section", route + "%2Fbad", "/dashboard/edit",
    "/dashboard/edit?project=bad", "/dashboard/billing", "/auth/oauth-success"];
  for (const current of cases) {
    const { reload, fail, preload } = freshEntry(current);
    const error = moduleError();
    preload(error);
    fail(error);
    expect(reload, current).not.toHaveBeenCalled();
  }
  for (const source of [origin + "/?ref=x", origin + "/auth/login", origin + "/dashboard"]) {
    const { reload, fail, preload } = freshEntry(route, "navigate", source);
    const error = moduleError();
    preload(error);
    fail(error);
    expect(reload).not.toHaveBeenCalled();
  }
  for (const check of ["unknown", "foreign", "other", "different"]) {
    const { reload, fail, preload } = freshEntry();
    const error = moduleError();
    preload(error);
    fail(error, check === "different" ? route + "x" : route,
      check === "foreign" ? "another@example.test" : owner,
      check === "unknown" ? null : check === "other" ? [] : [{ id }]);
    expect(reload).not.toHaveBeenCalled();
  }
});

it("requires the same Vite failure for the entry asset and retains a blocked reload fallback", () => {
  for (const error of [missing, moduleError(asset + "?x=1"), moduleError(asset.replace("example", "other")),
      new Error("Render error"), new TypeError("Importing a module script failed."),
      moduleError(asset.replace("EditorPage", "EditorPanel"))]) {
    const { tab, reload, fail, preload } = freshEntry();
    preload(error);
    fail(error);
    expect(reload).not.toHaveBeenCalled();
    tab.dispatchEvent(new Event("pagehide"));
  }
  const first = freshEntry();
  first.preload(moduleError());
  first.fail(moduleError());
  expect(first.reload).not.toHaveBeenCalled();
  const blocked = freshEntry();
  blocked.reload.mockImplementation(() => { throw new Error("blocked"); });
  const error = moduleError();
  blocked.preload(error);
  blocked.fail(error);
  blocked.fail(error);
  expect(blocked.reload).toHaveBeenCalledOnce();
});

const analyzer = "/dashboard/analyze";
const workspace = { profile: { email: owner }, projects: [{ id }] };

it("offers one inert, freshly checked project link after a failed Analyzer to editor navigation", async () => {
  const { tab, preload, reload } = freshEntry(analyzer);
  vi.stubGlobal("sessionStorage", { getItem: () => null });
  tab.location.hash = route;
  tab.dispatchEvent(new Event("hashchange"));
  const error = moduleError();
  await expect(loadEditorModule(async () => {
    preload(error);
    throw error;
  })).rejects.toBe(error);
  const render = (previous: string, reason: Error, current = route) => {
    const props = {
      route: current, children: "Editor",
      onModuleError: (cause: unknown) => recoverSavedEditorEntry(cause, current, owner, workspace),
      savedEditorRetry: () => savedEditorTab(current, owner, workspace),
    };
    const shell = new RouteLoadBoundary(props);
    shell.state = {
      ...shell.state,
      ...RouteLoadBoundary.getDerivedStateFromProps(props, { route: previous }),
      ...RouteLoadBoundary.getDerivedStateFromError(reason),
    };
    shell.componentDidCatch(reason);
    return renderToStaticMarkup(<>{shell.render()}</>);
  };
  const html = render(analyzer + "?experiment=opening", error);
  const reopen = "/dashboard/reopen-project";
  expect(html).toContain('href="' + origin + "/#" + reopen + "?project=" + id + '"');
  expect(html).toContain('target="_blank" rel="noopener noreferrer"');
  expect(html).toContain("Riprova in una nuova scheda");
  expect(html).not.toMatch(/<button|experiment|owner@|EditorPage-/);
  expect(resolveSavedProject(reopen, "?project=" + id, owner, workspace)).toBe(route);
  expect(resolveSavedProject(reopen, "?project=" + id, owner, { ...workspace, projects: [] })).toBe("/dashboard");
  for (const previous of [route, reopen, "/dashboard/edit", "/dashboard/billing", "/auth/login"])
    expect(render(previous, error)).toContain("<button");
  for (const reason of [moduleError(), missing, moduleError(asset + "?v=1"), new Error("Render error")]) {
    await expect(loadEditorModule(async () => {
      preload(reason.message === error.message ? error : reason);
      throw reason;
    })).rejects.toBe(reason);
    expect(render(analyzer, reason)).toContain("<button");
  }
  const late = moduleError();
  await expect(loadEditorModule(async () => {
    tab.location.hash = route + "2";
    preload(late);
    throw late;
  })).rejects.toBe(late);
  tab.location.hash = route;
  expect(render(analyzer, late)).toContain("<button");
  expect(reload).not.toHaveBeenCalled();
});

it("does not copy actions, uncertain ownership, another tab's scope or stale locations into a retry", () => {
  const { tab } = freshEntry(analyzer);
  vi.stubGlobal("sessionStorage", { getItem: () => null });
  for (const current of [route + "&asset=a", route + "&optimize=1", route + "&panel=styles",
    route + "&project=" + id, route + "#section", route + "%26job%3D1", route.replace("-", "%2D"),
    "/dashboard/edit", "/auth/oauth-success", "/dashboard/reopen-project?project=" + id]) {
    tab.location.hash = current;
    expect(savedEditorTab(current, owner, workspace), current).toBeUndefined();
  }
  expect(savedEditorTab(route, owner, workspace)).toBeUndefined();
  tab.location.hash = route;
  expect(savedEditorTab(route, owner)).toBeUndefined();
  expect(savedEditorTab(route, "other@example.test", workspace)).toBeUndefined();
  expect(savedEditorTab(route, owner, { ...workspace, projects: [] })).toBeUndefined();
  tab.location.search = "?checkout=1";
  expect(savedEditorTab(route, owner, workspace)).toBeUndefined();
  tab.location.search = "";
  tab.navigator.onLine = false;
  expect(savedEditorTab(route, owner, workspace)).toBeUndefined();
  tab.navigator.onLine = true;
  vi.stubGlobal("sessionStorage", { getItem: () => "another-brand" });
  expect(savedEditorTab(route, owner, workspace)).toBeUndefined();
  vi.stubGlobal("sessionStorage", { getItem: () => { throw new Error("blocked"); } });
  expect(savedEditorTab(route, owner, workspace)).toBeUndefined();
});
