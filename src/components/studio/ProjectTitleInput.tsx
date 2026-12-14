interface TitleProps {
  title: string;
  draft: string | null;
  label: string;
  onDraft: (value: string | null) => void;
  onRename: (title: string) => void;
}

/** A clean input follows the workspace, including titles refreshed from another tab.
 * Enter uses the same commit as Tab and clicks outside the input. */
export function ProjectTitleInput({ title, draft, label, onDraft, onRename }: TitleProps) {
  return (
    <input
      value={draft ?? title}
      onChange={event => {
        const value = event.currentTarget.value;
        onDraft(value === title ? null : value);
      }}
      onKeyDown={event => {
        if (event.key !== "Enter" || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;
        event.preventDefault();
        event.currentTarget.blur();
      }}
      onBlur={event => {
        if (draft === null) return;
        const next = event.currentTarget.value.trim();
        onDraft(null);
        if (next && next !== title) onRename(next);
      }}
      className="editor-project-title w-full border-0 bg-transparent p-0 font-semibold outline-none placeholder:text-foreground/70"
      aria-label={label}
    />
  );
}
