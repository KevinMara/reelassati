import { afterEach, expect, it, vi } from "vitest";
import { studioSignIn } from "@/lib/auth-next";
import { RouteLoadBoundary } from "../RouteLoadBoundary";
import { releaseEntryScreen } from "./entry-screen";
import { hasEntryPlayed, markEntryPlayed } from "./EntryAnimation";

vi.mock("@/lib/i18n/ui", () => ({ useUiText: () => (key: string) => key }));
afterEach(() => vi.unstubAllGlobals());

function page() {
  const remove = vi.fn();
  const cover = { remove };
  const doc = {
    documentElement: { classList: { remove: vi.fn() } },
    getElementById: (id: string) => id === "entry-boot-screen" ? cover : null,
  };
  vi.stubGlobal("document", doc);
  return { remove, release: doc.documentElement.classList.remove };
}

it("uncovers the login after a direct editor visit, retaining only an inert project locator", () => {
  const { remove, release } = page();
  const route = "/dashboard/edit";
  releaseEntryScreen(route);
  expect(remove).not.toHaveBeenCalled();
  const redirect = new URL(studioSignIn(route, "?project=project-proof&run=auto", false), "https://local.test");
  expect(redirect.searchParams.get("next")).toBe("/dashboard/reopen-project?project=project-proof");
  releaseEntryScreen(redirect.pathname);
  expect(release).toHaveBeenCalledWith("entry-route-pending");
  expect(remove).toHaveBeenCalledOnce();
});

it("keeps the boot cover until the normal signed-in handoff or a load failure", () => {
  const { remove } = page();
  releaseEntryScreen("/dashboard");
  releaseEntryScreen("/dashboard/reopen-project");
  expect(remove).not.toHaveBeenCalled();
  releaseEntryScreen();
  expect(remove).toHaveBeenCalledOnce();
  const fail = new RouteLoadBoundary({ route: "/dashboard/edit", children: null });
  fail.componentDidCatch(new Error("entry chunk failed"));
  expect(remove).toHaveBeenCalledTimes(2);
});

it("can dismiss the entry animation when the browser denies tab storage", () => {
  vi.stubGlobal("window", {});
  const denied = () => { throw new Error("storage not available"); };
  vi.stubGlobal("sessionStorage", { getItem: denied, setItem: denied });
  expect(hasEntryPlayed()).toBe(true);
  expect(() => markEntryPlayed()).not.toThrow();
});
