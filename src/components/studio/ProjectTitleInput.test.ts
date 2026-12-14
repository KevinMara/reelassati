import { describe, expect, it, vi } from "vitest";
import { ProjectTitleInput } from "./ProjectTitleInput";

// Mount the stateless field's handlers without a browser or workspace service.
// The fake input sends the same blur event for Enter and ordinary focus loss.
function input() {
  let title = "Untitled short";
  let draft: string | null = null;
  const onRename = vi.fn((next: string) => { title = next; });
  const render = () => ProjectTitleInput({
    title,
    draft,
    label: "Project title",
    onDraft: value => { draft = value; },
    onRename,
  }).props;
  const blur = () => render().onBlur({ currentTarget: { value: render().value } });
  return {
    render, blur, onRename,
    refresh(next: string) { title = next; },
    type(value: string) { render().onChange({ currentTarget: { value } }); },
    press(key: string, isComposing = false, keyCode = 13) {
      const preventDefault = vi.fn();
      render().onKeyDown({ key, nativeEvent: { isComposing, keyCode }, preventDefault, currentTarget: { blur } });
      return preventDefault;
    },
  };
}

describe("editor project title", () => {
  it("commits once on Enter, before a later focus change", () => {
    const field = input();
    field.type("  QA · Auto classica · Auto · 14 dicembre  ");
    expect(field.onRename).not.toHaveBeenCalled();
    expect(field.press("Enter")).toHaveBeenCalled();
    expect(field.onRename).toHaveBeenCalledWith("QA · Auto classica · Auto · 14 dicembre");
    field.blur();
    expect(field.onRename).toHaveBeenCalledTimes(1);
    expect(field.render().value).toBe("QA · Auto classica · Auto · 14 dicembre");
  });
  it("keeps normal focus-loss commits and restores the current title for empty or unchanged drafts", () => {
    const field = input();
    field.type("Road test");
    field.blur();
    for (const value of ["", "  ", "Road test", " Road test "]) {
      field.type(value);
      field.blur();
      expect(field.render().value).toBe("Road test");
    }
    expect(field.onRename).toHaveBeenCalledTimes(1);
  });
  it("does not commit an input-method composition or intercept Tab", () => {
    const field = input();
    field.type("編集");
    expect(field.press("Enter", true)).not.toHaveBeenCalled();
    expect(field.press("Enter", false, 229)).not.toHaveBeenCalled();
    expect(field.press("Tab")).not.toHaveBeenCalled();
    expect(field.onRename).not.toHaveBeenCalled();
    field.blur();
    expect(field.onRename).toHaveBeenCalledWith("編集");
  });
  it("follows a refreshed title while clean without writing back stale data", () => {
    const field = input();
    field.refresh("Renamed elsewhere");
    expect(field.render().value).toBe("Renamed elsewhere");
    field.blur();
    expect(field.onRename).not.toHaveBeenCalled();
    field.type("New local draft");
    field.refresh("Renamed elsewhere");
    expect(field.render().value).toBe("New local draft");
  });
});
