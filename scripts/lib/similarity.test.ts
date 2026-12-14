import { describe, expect, it } from 'vitest';
import { longestRun, normalize, overlap, shingles } from './similarity';

describe('similarity', () => {
  it('keeps prose words and drops code, commands, flags and technical tokens', () => {
    const md = [
      '---',
      'title: Pods',
      '---',
      'A **Pod** is the [smallest unit](https://k8s.io/x) you deploy.',
      '```yaml',
      'apiVersion: v1',
      'kind: Pod',
      '```',
      'Run `kubectl get pods` or kubectl get pods --all-namespaces on node-1 with /etc/hosts and app_name, k8s v1.31.',
      '{{< note >}}Shortcodes go.{{< /note >}}',
    ].join('\n');
    expect(normalize(md)).toEqual(
      'a pod is the smallest unit you deploy run or kubectl get pods on with and shortcodes go'.split(' '),
    );
  });

  it('drops literal blocks and directives in reStructuredText', () => {
    const rst = 'Use the module::\n\n    - name: install\n      apt: name=nginx\n\n.. note:: hidden\n\nIt installs packages.';
    expect(normalize(rst, 'rst')).toEqual('use the module it installs packages'.split(' '));
  });

  it('cuts word 8-grams', () => {
    expect(shingles('a b c d e f g h i'.split(' '))).toEqual(['a b c d e f g h', 'b c d e f g h i']);
    expect(shingles('a b c'.split(' '))).toEqual([]);
  });

  it('finds the longest run of shared consecutive words', () => {
    const src = 'the scheduler places a pod on a node that has enough free resources for its requests'.split(' ');
    const theirs = new Set(shingles(src));
    const ours = 'remember that the scheduler places a pod on a node that has enough free resources so plan ahead'.split(' ');
    const run = longestRun(ours, theirs);
    expect(run.words).toBe(13); // "the scheduler ... resources"
    expect(ours.slice(run.start, run.start + run.words).join(' ')).toBe('the scheduler places a pod on a node that has enough free resources');
    expect(longestRun('nothing in common at all with that page here'.split(' '), theirs).words).toBe(0);
  });

  it('measures shingle overlap', () => {
    const theirs = new Set(['a b c d e f g h']);
    expect(overlap(['a b c d e f g h', 'x'], theirs)).toBe(0.5);
    expect(overlap([], theirs)).toBe(0);
  });
});
