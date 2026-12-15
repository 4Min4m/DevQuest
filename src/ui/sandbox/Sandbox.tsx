import { useMemo, useState } from 'react';
import { buildInitialState } from '../../game/initialState';
import { findPreset, SANDBOX_PRESETS } from '../../game/sandboxPresets';
import { createShell } from '../../sim/core';
import { navigate } from '../router';
import { TerminalPane } from '../terminal/TerminalPane';
import { Button } from '../components/Button';
import './sandbox.css';

const banner = (title: string, tips: string[]) =>
  `\x1b[1;36mSandbox\x1b[0m — ${title}. Free practice: no missions, no hearts, nothing is saved.\n` +
  tips.join('\n') +
  '\nType \x1b[1mhelp\x1b[0m for all commands.\n\n';

/** A fresh simulated machine to experiment with freely, plain or from a preset. Every pack is loaded (App.tsx). */
export function Sandbox({ preset: presetId }: { preset?: string }) {
  const preset = findPreset(presetId);
  const [generation, setGeneration] = useState(0);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const shell = useMemo(() => createShell(buildInitialState(preset.spec)), [preset, generation]);
  return (
    <div className="sandbox">
      <div className="sandbox-bar">
        <span className="sandbox-eyebrow">Sandbox</span>
        <label className="sandbox-preset">
          <span>Start with</span>
          <select value={preset.id} onChange={(e) => navigate({ view: 'sandbox', preset: e.target.value === 'linux' ? undefined : e.target.value })}>
            {SANDBOX_PRESETS.map((p) => (
              <option key={p.id} value={p.id}>
                {p.icon} {p.title}
              </option>
            ))}
          </select>
        </label>
        <span className="sandbox-summary">{preset.summary}</span>
        <Button variant="secondary" size="sm" onClick={() => setGeneration((g) => g + 1)}>
          Reset machine
        </Button>
      </div>
      <main className="terminal-area">
        <TerminalPane key={`${preset.id}:${generation}`} shell={shell} banner={banner(preset.title, preset.tips)} />
      </main>
    </div>
  );
}
