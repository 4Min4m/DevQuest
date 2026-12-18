/** cmctl, cert-manager's CLI: version, check api, status certificate, renew. */
import { clusterOf, emit, getObj, iso, listObjs } from '../kube/cluster';
import { settle } from '../kube/controllers';
import type { CommandDef } from '../shell/types';
import { unpem, type Cert } from '../security/tls';
import { CM_VERSION, condition, issuerRefOf, setCondition, unb64 } from './common';
import { certManagerInstalled } from './kinds';
import { findIssuer } from './issuers';

const cond = (o: { status?: { conditions?: { type: string; status: string; reason: string; message: string }[] } }, indent: string) =>
  (o.status?.conditions ?? []).map((c) => `${indent}${c.type}: ${c.status}, Reason: ${c.reason}, Message: ${c.message}\n`).join('');

export const cmctl: CommandDef = {
  name: 'cmctl',
  summary: 'cert-manager CLI: status certificate, renew, check api',
  run(ctx) {
    const host = ctx.state.context?.host ?? ctx.state;
    const args = ctx.args.filter((a, i) => !['-n', '--namespace'].includes(a) && !['-n', '--namespace'].includes(ctx.args[i - 1] ?? ''));
    const nsFlag = ctx.args.findIndex((a) => a === '-n' || a === '--namespace');
    const ns = nsFlag >= 0 ? ctx.args[nsFlag + 1] : args.find((a) => a.startsWith('--namespace='))?.slice(12) ?? (host.kube?.namespace ?? 'default');
    const [sub, what, name] = args.filter((a) => !a.startsWith('--namespace='));
    if (sub === 'version') {
      ctx.out(`Client Version: util.Version{GitVersion:"${CM_VERSION}", GitCommit:"", GitTreeState:"", GoVersion:"go1.23.2", Compiler:"gc", Platform:"linux/amd64"}\n`);
      if (!ctx.args.includes('--client')) ctx.out(host.kube && certManagerInstalled(host.kube) ? `Server Version: &versionchecker.Version{Detected:"${CM_VERSION}", Sources:map[crdLabelVersion:${CM_VERSION}]}\n` : '');
      return 0;
    }
    if (!host.kube || !certManagerInstalled(host.kube)) {
      if (sub === 'check' && what === 'api') {
        ctx.err('Not ready: the cert-manager CRDs are not yet installed on the Kubernetes API server\n');
        return 1;
      }
      ctx.err('error: the server could not find the requested resource (cert-manager is not installed)\n');
      return 1;
    }
    const ks = clusterOf(host);
    settle(host);
    if (sub === 'check' && what === 'api') {
      ctx.out('The cert-manager API is ready\n');
      return 0;
    }
    if (sub === 'renew') {
      const all = ctx.args.includes('--all');
      const targets = all ? listObjs(ks, 'Certificate', ns) : [what].filter(Boolean).map((n) => getObj(ks, 'Certificate', ns, n!));
      if (!targets.length) {
        ctx.err('Error: please supply one or more Certificate resource names or use the --all flag to renew all Certificate resources\n');
        return 1;
      }
      for (const [i, c] of targets.entries()) {
        if (!c) {
          ctx.err(`Error: failed to get Certificate ${ns}/${[what][i]}: certificates.cert-manager.io "${[what][i]}" not found\n`);
          return 1;
        }
        setCondition(c, host.clock, 'Issuing', 'True', 'ManuallyTriggered', 'Certificate re-issuance manually triggered');
        emit(ks, host.clock, c, 'Normal', 'Issuing', 'Certificate re-issuance manually triggered', 'cmctl');
        ctx.out(`Manually triggered issuance of Certificate ${ns}/${c.metadata.name}\n`);
      }
      settle(host);
      return 0;
    }
    if (sub === 'status' && (what === 'certificate' || what === 'cert')) {
      const c = name ? getObj(ks, 'Certificate', ns, name) : undefined;
      if (!c) {
        ctx.err(`error: error when getting Certificate resource: certificates.cert-manager.io "${name ?? ''}" not found\n`);
        return 1;
      }
      let out = `Name: ${c.metadata.name}\nNamespace: ${ns}\nCreated at: ${c.metadata.creationTimestamp}\nConditions:\n${cond(c, '  ')}DNS Names:\n${(c.spec.dnsNames ?? []).map((d: string) => `- ${d}\n`).join('')}`;
      const issuer = findIssuer(ks, c);
      const ref = issuerRefOf(c);
      out += issuer ? `Issuer:\n  Name: ${ref.name}\n  Kind: ${ref.kind}\n  Conditions:\n${cond(issuer, '    ')}` : `error when getting Issuer: ${ref.kind.toLowerCase()}s.cert-manager.io "${ref.name}" not found\n`;
      const s = getObj(ks, 'Secret', ns, c.spec.secretName);
      const cert = s ? unpem<Cert>('cert', unb64(s.data?.['tls.crt']))[0] : undefined;
      if (!s) out += `error when finding Secret "${c.spec.secretName}": secrets "${c.spec.secretName}" not found\n`;
      else if (cert) out += `Secret:\n  Name: ${s.metadata.name}\n  Issuer Country: ${cert.issuer.C ?? ''}\n  Issuer Organisation: ${cert.issuer.O ?? ''}\n  Issuer Common Name: ${cert.issuer.CN ?? ''}\n  Key Usage: Digital Signature, Key Encipherment\n  Public Key Algorithm: RSA\n  Signature Algorithm: SHA256-RSA\n  Subject Key Id: ${cert.keyId.slice(0, 40)}\n  Serial Number: ${cert.serial}\n  Not Before: ${iso(cert.notBefore)}\n  Not After: ${iso(cert.notAfter)}\n  Renewal Time: ${c.status?.renewalTime ?? ''}\n`;
      const cr = listObjs(ks, 'CertificateRequest', ns).find((r) => r.metadata.ownerReferences?.some((o) => o.uid === c.metadata.uid) && !condition(r, 'Ready')?.status?.startsWith('T'));
      if (cr && condition(c, 'Issuing')) out += `CertificateRequest:\n  Name: ${cr.metadata.name}\n  Namespace: ${ns}\n  Conditions:\n${cond(cr, '    ')}`;
      const orders = listObjs(ks, 'Order', ns).filter((o) => cr && o.metadata.ownerReferences?.some((r) => r.uid === cr.metadata.uid));
      for (const o of orders) {
        out += `Order:\n  Name: ${o.metadata.name}\n  State: ${o.status?.state ?? ''}, Reason: ${o.status?.reason ?? ''}\n`;
        for (const ch of listObjs(ks, 'Challenge', ns).filter((x) => x.metadata.ownerReferences?.some((r) => r.uid === o.metadata.uid))) {
          out += `Challenges:\n- Name: ${ch.metadata.name}, Type: HTTP-01, Token: ${ch.spec.token}, Key: ${ch.spec.key}, State: ${ch.status?.state ?? ''}, Reason: ${ch.status?.reason ?? ''}, Processing: ${ch.status?.processing ?? false}, Presented: ${ch.status?.presented ?? false}\n`;
        }
      }
      ctx.out(out);
      return 0;
    }
    ctx.err(`opsipelago: cmctl ${[sub, what].filter(Boolean).join(' ')} is not simulated (try: cmctl status certificate NAME, cmctl renew NAME, cmctl check api, cmctl version)\n`);
    return 1;
  },
};
