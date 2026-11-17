import { describe, expect, it } from 'vitest';
import { createShell } from './index';
import { decodeSnapshot, encodeSnapshot } from './snapshot';
import type { SimState } from './state';
import { makeShell } from './testing';

const roundTrip = <T>(v: T): T => decodeSnapshot<T>(JSON.parse(JSON.stringify(encodeSnapshot(v))));

describe('machine snapshots', () => {
  it('round-trips plain data, special numbers and keys that look like markers', () => {
    const v = { a: 1, b: [true, null, 'x', { c: -0.5 }], inf: Infinity, $ref: 'not a marker', nested: { $id: 3 }, skip: undefined };
    expect(roundTrip(v)).toEqual({ a: 1, b: [true, null, 'x', { c: -0.5 }], inf: Infinity, $ref: 'not a marker', nested: { $id: 3 } });
  });

  it('keeps shared objects shared and survives cycles', () => {
    const dir = { files: ['a'] };
    const v: { volume: typeof dir; container: { mount: typeof dir }; self?: unknown; list: (typeof dir)[] } = { volume: dir, container: { mount: dir }, list: [dir] };
    v.self = v;
    const back = roundTrip(v);
    expect(back.container.mount).toBe(back.volume);
    expect(back.list[0]).toBe(back.volume);
    expect(back.self).toBe(back);
    back.volume.files.push('b');
    expect(back.container.mount.files).toEqual(['a', 'b']);
  });

  it('restores a machine that keeps working: files, Docker volumes, Git and Kubernetes', () => {
    const t = makeShell();
    t.setup(
      'echo hello > note.txt',
      'docker volume create data',
      'docker run -d --name db -v data:/var/lib/postgresql/data -e POSTGRES_PASSWORD=x postgres',
      'docker exec db sh -c "echo row > /var/lib/postgresql/data/table"',
      'git init -q repo && cd repo && echo one > f && git add f && git commit -qm first && cd ..',
      'kubectl create deployment web --image=nginx --replicas=2',
      'sleep 30',
    );
    const state = roundTrip(t.state);
    const shell = createShell(state as SimState);
    const run = (line: string) => {
      const r = shell.run(line);
      return { out: r.output.filter((c) => c.stream === 'stdout').map((c) => c.text).join(''), code: r.exitCode };
    };
    expect(run('cat note.txt').out).toBe('hello\n');
    expect(run('git -C repo log --oneline | wc -l').out).toBe('1\n');
    expect(run('kubectl get deployment web -o jsonpath={.status.readyReplicas}').out).toBe('2');
    // The volume is still the same directory inside the container and for a new one.
    expect(run('docker exec db sh -c "echo second >> /var/lib/postgresql/data/table"').code).toBe(0);
    expect(run('docker run -v data:/d alpine cat /d/table').out).toBe('row\nsecond\n');
    // The original machine is untouched by what happened in the copy.
    expect(t.run('docker run -v data:/d alpine cat /d/table').out).toBe('row\n');
  });
});
