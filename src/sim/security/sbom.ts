/**
 * Software Bills of Materials: what an image contains (OS packages of its base, language packages in
 * its files), written by `syft` (table, CycloneDX, SPDX) or `trivy image --format cyclonedx|spdx-json`,
 * and read back by `trivy sbom` to find vulnerabilities without the image.
 */
import { DockerEngine } from '../docker/engine';
import { findCatalog, parseRef } from '../docker/catalog';
import { fullImageRef } from '../forge';
import type { CommandDef } from '../shell/types';
import type { SimState } from '../state';
import type { DirNode } from '../vfs/types';
import { scanImage } from './trivy';
import { CURRENT_DEBIAN, IMAGE_VULNS, PKG_VULNS, versionLess, type Vuln } from './vulndb';

export interface Component {
  name: string;
  version: string;
  type: 'deb' | 'apk' | 'npm' | 'python';
  purl: string;
}

export interface Inventory {
  image: string;
  digest: string;
  os: string;
  components: Component[];
}

const DEBIAN_BASE: [string, string][] = [
  ['apt', '2.6.1'], ['base-files', '12.4+deb12u7'], ['bash', '5.2.15-2+b7'], ['ca-certificates', '20230311'], ['coreutils', '9.1-1'], ['dpkg', '1.21.22'],
  ['gzip', '1.12-1'], ['grep', '3.8-5'], ['libc6', '2.36-9+deb12u8'], ['libssl3', '3.0.14-1~deb12u2'], ['openssl', '3.0.14-1~deb12u2'], ['sed', '4.9-1'],
  ['tar', '1.34+dfsg-1.2+deb12u1'], ['tzdata', '2024a-0+deb12u1'], ['zlib1g', '1:1.2.13.dfsg-1'],
];
const ALPINE_BASE: [string, string][] = [
  ['alpine-baselayout', '3.6.5-r0'], ['apk-tools', '2.14.4-r0'], ['busybox', '1.36.1-r29'], ['ca-certificates-bundle', '20240705-r0'], ['libcrypto3', '3.3.2-r0'], ['libssl3', '3.3.2-r0'], ['musl', '1.2.5-r0'], ['zlib', '1.3.1-r1'],
];

const hex = (seed: string) => {
  let out = '';
  for (let i = 0; out.length < 64; i++) {
    let h = 0x811c9dc5;
    for (const ch of `${seed}#${i}`) h = Math.imul(h ^ ch.charCodeAt(0), 0x01000193) >>> 0;
    out += h.toString(16).padStart(8, '0');
  }
  return out;
};

/** Language packages declared in a lockfile or requirements.txt (all of them, not only vulnerable ones). */
function langDeps(file: string, text: string): Component[] {
  const name = file.split('/').pop();
  if (name === 'requirements.txt') {
    return text.split('\n').flatMap((l) => {
      const m = /^\s*([A-Za-z0-9_.-]+)\s*==\s*([\w.]+)/.exec(l);
      return m ? [{ name: m[1].toLowerCase(), version: m[2], type: 'python' as const, purl: `pkg:pypi/${m[1].toLowerCase()}@${m[2]}` }] : [];
    });
  }
  if (name === 'package-lock.json' || name === 'package.json') {
    try {
      const j = JSON.parse(text) as { packages?: Record<string, { version?: string }>; dependencies?: Record<string, string | { version: string }> };
      const deps: [string, string][] = j.packages
        ? Object.entries(j.packages).filter(([k, v]) => k.startsWith('node_modules/') && v.version).map(([k, v]) => [k.slice(13), v.version!])
        : Object.entries(j.dependencies ?? {}).map(([k, v]) => [k, typeof v === 'string' ? v.replace(/^[\^~]/, '') : v.version]);
      return deps.map(([n, v]) => ({ name: n, version: v, type: 'npm' as const, purl: `pkg:npm/${n}@${v}` }));
    } catch {
      return [];
    }
  }
  return [];
}

function walk(node: DirNode, path: string, visit: (p: string, content: string) => void, depth = 0): void {
  if (depth > 6) return;
  for (const [name, child] of Object.entries(node.children)) {
    if (depth === 0 && ['proc', 'sys', 'dev', 'usr', 'lib', 'bin', 'sbin', 'etc', 'var'].includes(name)) continue;
    if (name === 'node_modules') continue;
    const p = `${path}/${name}`;
    if (child.type === 'dir') walk(child, p, visit, depth + 1);
    else if (child.type === 'file') visit(p, child.content);
  }
}

/** What an image contains: a local Docker image, a catalog image, or one only in the registry. */
export function inventory(state: SimState, ref: string): Inventory | null {
  const local = state.docker ? new DockerEngine(state, { silent: true }).findImage(ref) : undefined;
  const pushed = state.registry?.images[fullImageRef(ref)];
  const { repository, tag } = parseRef(ref);
  if (!local && !pushed && !findCatalog(repository)?.tags.some((t) => t.name === tag)) return null;
  const scan = scanImage(state, ref);
  const os = scan?.os ?? 'debian 12.7';
  const alpine = os.startsWith('alpine');
  const distro = alpine ? `alpine-${os.split(' ')[1]}` : `debian-${os.split(' ')[1].split('.')[0]}`;
  const pkgs = new Map<string, string>(alpine ? ALPINE_BASE : DEBIAN_BASE);
  for (const v of scan?.targets[0]?.vulns ?? []) pkgs.set(v.pkg, v.installed);
  const components: Component[] = [...pkgs.entries()].sort(([a], [b]) => (a < b ? -1 : 1)).map(([name, version]) => ({ name, version, type: alpine ? 'apk' : 'deb', purl: `pkg:${alpine ? 'apk/alpine' : 'deb/debian'}/${name}@${encodeURIComponent(version)}?arch=${alpine ? 'x86_64' : 'amd64'}&distro=${distro}` }));
  if (local && (local as { fs?: DirNode }).fs) walk((local as { fs: DirNode }).fs, '', (p, content) => components.push(...langDeps(p, content)));
  const digest = pushed?.digest ?? hex(`image:${scan?.display ?? ref}`);
  return { image: scan?.display ?? ref, digest: `sha256:${digest.replace(/^sha256:/, '')}`, os, components };
}

// ------------------------------------------------------------------ formats

const iso = (t: number) => new Date(t).toISOString().replace(/\.\d+Z$/, 'Z');
const uuid = (seed: string) => {
  const h = hex(seed);
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`;
};

export function cyclonedx(inv: Inventory, clock: number, tool: 'syft' | 'trivy'): string {
  const doc = {
    $schema: 'http://cyclonedx.org/schema/bom-1.6.schema.json',
    bomFormat: 'CycloneDX',
    specVersion: '1.6',
    serialNumber: `urn:uuid:${uuid(`${inv.image}${clock}`)}`,
    version: 1,
    metadata: {
      timestamp: iso(clock),
      tools: { components: [tool === 'syft' ? { type: 'application', author: 'anchore', name: 'syft', version: '1.14.0' } : { type: 'application', group: 'aquasecurity', name: 'trivy', version: '0.56.2' }] },
      component: { 'bom-ref': `${inv.image}@${inv.digest}`, type: 'container', name: inv.image.replace(/:[^:/]+$/, ''), version: inv.digest },
    },
    components: inv.components.map((c) => ({ 'bom-ref': c.purl, type: 'library', name: c.name, version: c.version, purl: c.purl, properties: [{ name: `${tool}:package:type`, value: c.type }] })),
  };
  return JSON.stringify(doc, null, 2) + '\n';
}

export function spdx(inv: Inventory, clock: number, tool: 'syft' | 'trivy'): string {
  const doc = {
    spdxVersion: 'SPDX-2.3',
    dataLicense: 'CC0-1.0',
    SPDXID: 'SPDXRef-DOCUMENT',
    name: inv.image,
    documentNamespace: `https://anchore.com/${tool}/image/${inv.image.replace(/[:/]/g, '-')}-${uuid(inv.image + clock)}`,
    creationInfo: { licenseListVersion: '3.25', creators: ['Organization: Anchore, Inc', tool === 'syft' ? 'Tool: syft-1.14.0' : 'Tool: trivy-0.56.2'], created: iso(clock) },
    packages: inv.components.map((c, i) => ({
      name: c.name,
      SPDXID: `SPDXRef-Package-${c.type}-${c.name}-${i}`,
      versionInfo: c.version,
      supplier: 'NOASSERTION',
      downloadLocation: 'NOASSERTION',
      externalRefs: [{ referenceCategory: 'PACKAGE-MANAGER', referenceType: 'purl', referenceLocator: c.purl }],
    })),
  };
  return JSON.stringify(doc, null, 2) + '\n';
}

export function syftTable(inv: Inventory): string {
  const rows = [['NAME', 'VERSION', 'TYPE'], ...inv.components.map((c) => [c.name, c.version, c.type])];
  const w = [0, 1].map((i) => Math.max(...rows.map((r) => r[i].length)));
  return rows.map((r) => `${r[0].padEnd(w[0])}  ${r[1].padEnd(w[1])}  ${r[2]}`).join('\n') + '\n';
}

/** Components listed in a CycloneDX or SPDX JSON document (by their purls). */
export function readSbom(text: string): { os: string; components: Component[] } | string {
  let doc: Record<string, unknown>;
  try {
    doc = JSON.parse(text);
  } catch {
    return 'failed to detect a format';
  }
  let purls: string[];
  if (doc.bomFormat === 'CycloneDX') purls = ((doc.components as { purl?: string }[]) ?? []).map((c) => c.purl ?? '').filter(Boolean);
  else if (typeof doc.spdxVersion === 'string') purls = ((doc.packages as { externalRefs?: { referenceType: string; referenceLocator: string }[] }[]) ?? []).flatMap((p) => (p.externalRefs ?? []).filter((r) => r.referenceType === 'purl').map((r) => r.referenceLocator));
  else return 'failed to detect a format';
  let os = '';
  const components = purls.flatMap((p): Component[] => {
    const m = /^pkg:(deb|apk|npm|pypi)\/(?:(?:debian|alpine)\/)?([^@]+)@([^?]+)(?:\?.*distro=([\w.-]+))?/.exec(p);
    if (!m) return [];
    if (m[4] && !os) os = m[4].replace('-', ' ').replace(/^debian 12$/, 'debian 12.7');
    return [{ name: decodeURIComponent(m[2]), version: decodeURIComponent(m[3]), type: m[1] === 'pypi' ? 'python' : (m[1] as Component['type']), purl: p }];
  });
  return { os: os || 'debian 12.7', components };
}

/** Vulnerabilities of SBOM components, from the offline database. */
export function sbomVulns(components: Component[]): { os: Vuln[]; npm: Vuln[]; python: Vuln[] } {
  const known = [...CURRENT_DEBIAN, ...Object.values(IMAGE_VULNS).flatMap((x) => x.vulns)];
  const os: Vuln[] = [];
  const npm: Vuln[] = [];
  const python: Vuln[] = [];
  for (const c of components) {
    if (c.type === 'deb' || c.type === 'apk') {
      for (const v of known) if (v.pkg === c.name && v.installed === c.version && !os.some((x) => x.id === v.id && x.pkg === v.pkg)) os.push(v);
    } else {
      const db = c.type === 'npm' ? PKG_VULNS.npm : PKG_VULNS.pip;
      for (const v of db[c.name.toLowerCase()] ?? []) if (versionLess(c.version, v.fixed)) (c.type === 'npm' ? npm : python).push({ pkg: c.name, id: v.id, severity: v.severity, installed: c.version, fixed: v.fixed, title: v.title });
    }
  }
  return { os, npm, python };
}

// ------------------------------------------------------------------ syft

export const syft: CommandDef = {
  name: 'syft',
  summary: 'generate an SBOM for a container image (-o table|cyclonedx-json|spdx-json[=FILE])',
  run(ctx) {
    const args = ctx.args.filter((a) => a !== 'scan' && a !== 'packages');
    if (args.includes('version') || args.includes('--version')) {
      ctx.out('Application:   syft\nVersion:       1.14.0\nBuildDate:     2026-09-24T16:01:23Z\nGitCommit:     4a28b6e6\nGitDescription: v1.14.0\nPlatform:      linux/amd64\nGoVersion:     go1.23.1\nCompiler:      gc\n');
      return 0;
    }
    const outputs: string[] = [];
    let target: string | undefined;
    for (let i = 0; i < args.length; i++) {
      const a = args[i];
      if (a === '-o' || a === '--output') outputs.push(args[++i] ?? '');
      else if (a.startsWith('--output=')) outputs.push(a.slice(9));
      else if (a === '--file') outputs.push(`table=${args[++i]}`);
      else if (a === '-q' || a === '--quiet') continue;
      else if (!a.startsWith('-')) target = a;
    }
    if (!target) {
      ctx.err('an image/directory argument is required\n');
      return 1;
    }
    if (/^(dir|file):/.test(target) || target === '.') {
      ctx.err('opsipelago: syft scans container images here (syft IMAGE); for a directory use trivy fs\n');
      return 1;
    }
    const ref = target.replace(/^(docker|registry):/, '');
    const inv = inventory(ctx.state, ref);
    if (!inv) {
      ctx.err(`1 error occurred:\n\t* could not determine source: errors occurred attempting to resolve '${ref}':\n  - docker: unable to find image "${ref}"\n  - registry: unable to fetch image "${ref}": GET https://${ref.split('/')[0].includes('.') ? ref.split('/')[0] : 'index.docker.io'}/v2/: MANIFEST_UNKNOWN\n`);
      return 1;
    }
    if (!args.includes('-q') && !args.includes('--quiet')) ctx.note(` ✔ Loaded image                    ${inv.image}\n ✔ Parsed image                    ${inv.digest}\n ✔ Cataloged contents              ${inv.digest.slice(7, 71)}\n   ├── ✔ Packages                        [${inv.components.length} packages]\n   └── ✔ Executables                     [${inv.components.length * 7} executables]\n`);
    for (const o of outputs.length ? outputs : ['table']) {
      const [format, file] = o.split('=');
      const text = format === 'cyclonedx-json' ? cyclonedx(inv, ctx.state.clock, 'syft') : format === 'spdx-json' ? spdx(inv, ctx.state.clock, 'syft') : format === 'table' ? syftTable(inv) : format === 'json' || format === 'syft-json' ? JSON.stringify({ artifacts: inv.components, source: { type: 'image', target: { userInput: ref, manifestDigest: inv.digest } } }, null, 2) + '\n' : null;
      if (text === null) {
        ctx.err(`1 error occurred:\n\t* unsupported output format "${format}", supported formats are: [cyclonedx-json cyclonedx-xml github-json purls spdx-json spdx-tag-value syft-json syft-table syft-text template]\n`);
        return 1;
      }
      if (file) ctx.vfs.writeFile(ctx.resolve(file), text);
      else ctx.out(text);
    }
    return 0;
  },
};
