/**
 * API server audit logging (kubeadm clusters): every request is matched against the audit policy
 * loaded when the API server started; the first matching rule's level decides, and events are
 * appended as JSON lines to the log file on the control-plane node.
 */
import { requestHooks } from '../cli/common';
import { iso } from '../cluster';
import type { ResourceInfo } from '../cluster';
import { Vfs } from '../../vfs/vfs';
import { dirname } from '../../vfs/path';
import type { J } from '../types';
import { controlPlaneNode, isKubeadm } from './health';

const ROOT = { name: 'root', groups: ['root'] };

interface Req {
  verb: string;
  group: string;
  resource: string;
  sub?: string;
  namespace?: string;
  name?: string;
  user: string;
  groups: string[];
}

const listOr = (rule: unknown[] | undefined, v: string | undefined) => !rule || !rule.length || rule.includes('*') || (v !== undefined && rule.includes(v));

/** The level of the first rule matching the request (None when none does). */
export function auditLevel(rules: J[], r: Req): string {
  for (const rule of rules) {
    if (!listOr(rule.users, r.user)) continue;
    if (rule.userGroups?.length && !r.groups.some((g) => rule.userGroups.includes(g))) continue;
    if (!listOr(rule.verbs, r.verb)) continue;
    if (rule.namespaces?.length && !(r.namespace !== undefined && rule.namespaces.includes(r.namespace)) && !(rule.namespaces.includes('') && r.namespace === undefined)) continue;
    if (rule.nonResourceURLs?.length && !rule.resources?.length) continue;
    if (rule.resources?.length) {
      const res = r.sub ? `${r.resource}/${r.sub}` : r.resource;
      const hit = rule.resources.some((g: J) => (g.group === undefined || g.group === r.group || (g.group === '' && r.group === '')) && listOr(g.resources, res) && listOr(g.resourceNames, r.name));
      if (!hit) continue;
    }
    return String(rule.level ?? 'None');
  }
  return 'None';
}

requestHooks.push((k, verb, res: ResourceInfo, ns, name, sub, allowed) => {
  const ks = k.ks;
  if (!isKubeadm(ks) || !ks.audit) return;
  const host = k.ctx.state.context?.host ?? k.ctx.state;
  const m = host.machines?.[controlPlaneNode(ks).name];
  if (!m) return;
  const group = res.apiVersion.includes('/') ? res.apiVersion.split('/')[0] : '';
  const version = res.apiVersion.split('/').pop()!;
  const namespace = res.namespaced ? ns : undefined;
  const req: Req = { verb: verb === 'get' && !name ? 'list' : verb, group, resource: res.plural, sub, namespace, name, user: k.id.user, groups: k.id.groups };
  const level = auditLevel(ks.audit.rules, req);
  if (level === 'None') return;
  const base = group ? `/apis/${group}/${version}` : '/api/v1';
  const uri = `${base}${namespace ? `/namespaces/${namespace}` : ''}/${res.plural}${name ? `/${name}` : ''}${sub ? `/${sub}` : ''}`;
  const seq = (ks.auditSeq = (ks.auditSeq ?? 0) + 1);
  const id = `${seq.toString(16).padStart(8, '0')}-4a1c-4f2e-9b3d-${(0xa0000000 + seq).toString(16)}cafe`;
  const event: J = {
    kind: 'Event',
    apiVersion: 'audit.k8s.io/v1',
    level,
    auditID: id,
    stage: 'ResponseComplete',
    requestURI: uri,
    verb: req.verb,
    user: { username: req.user, groups: req.groups },
    sourceIPs: [host.machine?.ip ?? '192.168.100.1'],
    userAgent: 'kubectl/v1.31.2 (linux/amd64) kubernetes/5864a46',
    objectRef: { resource: res.plural, ...(namespace ? { namespace } : {}), ...(name ? { name } : {}), apiGroup: group || undefined, apiVersion: version, ...(sub ? { subresource: sub } : {}) },
    responseStatus: allowed === false ? { metadata: {}, status: 'Failure', reason: 'Forbidden', code: 403 } : { metadata: {}, code: verb === 'create' ? 201 : 200 },
    requestReceivedTimestamp: iso(k.now).replace('Z', '.000000Z'),
    stageTimestamp: iso(k.now).replace('Z', '.004211Z'),
    annotations: { 'authorization.k8s.io/decision': allowed === false ? 'forbid' : 'allow', 'authorization.k8s.io/reason': allowed === false ? '' : 'RBAC: allowed by ClusterRoleBinding "kubeadm:cluster-admins" of ClusterRole "cluster-admin" to Group "kubeadm:cluster-admins"' },
  };
  if (!event.objectRef.apiGroup) delete event.objectRef.apiGroup;
  const vfs = new Vfs(m.fs, ROOT, () => m.clock);
  try {
    vfs.mkdir(dirname(ks.audit.logPath), { parents: true });
    vfs.writeFile(ks.audit.logPath, JSON.stringify(event) + '\n', { append: true });
  } catch {
    /* an unwritable log: the API server would fail its requests; ignore here */
  }
});
