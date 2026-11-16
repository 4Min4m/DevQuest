/** Which pane of the lesson workspace a small screen shows (wide screens show them side by side). */
export type PaneTab = 'lessons' | 'task' | 'work';

interface Props {
  tab: PaneTab;
  onChange: (tab: PaneTab) => void;
  /** Label of the working pane: "Terminal" or "Questions". */
  workLabel: string;
  /** Show the lesson list tab (not in Interview Mode). */
  lessons?: boolean;
}

/** Tab bar for small screens; hidden by CSS on wide ones. */
export function WorkspaceTabs({ tab, onChange, workLabel, lessons = true }: Props) {
  const item = (id: PaneTab, label: string) => (
    <button role="tab" aria-selected={tab === id} className={tab === id ? 'active' : ''} onClick={() => onChange(id)}>
      {label}
    </button>
  );
  return (
    <div className="workspace-tabs" role="tablist" aria-label="Panes">
      {lessons && item('lessons', 'Lessons')}
      {item('task', 'Task')}
      {item('work', workLabel)}
    </div>
  );
}
