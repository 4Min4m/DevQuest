/** `packer`: init, validate, fmt, build (amazon-ebs into the mock AWS account), version. */
import { AMIS, AwsError, newId, runInstances, setInstanceState, type Caller } from '../aws/api';
import { callerFor } from '../aws/cli';
import { customImages, imageInfo, snapshotMachine } from '../aws/images';
import { machineShell } from '../machines';
import type { CommandContext, CommandDef } from '../shell/types';
import { formatHcl } from '../terraform/fmt';
import { dirname, joinPath } from '../vfs/path';
import { attr, evaluateTemplate, FileSrc, legacy, loadTemplate, PackerError, Template } from './template';

export const PACKER_VERSION = '1.11.2';
const PLUGIN = { source: 'github.com/hashicorp/amazon', version: '1.3.3' };

function pluginDir(ctx: CommandContext): string {
  return `${ctx.state.vars.HOME}/.config/packer/plugins/${PLUGIN.source}`;
}

function pluginInstalled(ctx: CommandContext): boolean {
  return ctx.vfs.exists(`${pluginDir(ctx)}/packer-plugin-amazon_v${PLUGIN.version}_x5.0_linux_amd64`);
}

/** The template files: a directory's *.pkr.hcl, or one file. */
function readTemplate(ctx: CommandContext, target: string | undefined): { files: FileSrc[]; dir: string } | string {
  const path = ctx.resolve(target ?? '.');
  if (!ctx.vfs.exists(path)) return `Error: Failed to read template\n\nstat ${target}: no such file or directory\n`;
  if (ctx.vfs.isDir(path)) {
    const names = ctx.vfs.readdir(path).filter((n) => n.endsWith('.pkr.hcl') || n.endsWith('.pkrvars.hcl'));
    const files = names.filter((n) => n.endsWith('.pkr.hcl')).map((n) => ({ name: n, text: ctx.vfs.readFile(joinPath(path, n)) }));
    if (!files.length) return `Error: Could not find any config file in ${target ?? '.'}\n\nA config file must be suffixed with \`.pkr.hcl\` or \`.pkr.json\`. A folder can be referenced.\n`;
    return { files, dir: path };
  }
  return { files: [{ name: target!, text: ctx.vfs.readFile(path) }], dir: dirname(path) };
}

function parseVars(ctx: CommandContext, args: string[], dir: string): { vars: Record<string, string>; rest: string[] } | string {
  const vars: Record<string, string> = {};
  for (const [k, v] of Object.entries(ctx.env)) if (k.startsWith('PKR_VAR_')) vars[k.slice(8)] = v;
  const rest: string[] = [];
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    const m = /^-var(?:=(.*))?$/.exec(a);
    const f = /^-var-file(?:=(.*))?$/.exec(a);
    if (m) {
      const kv = m[1] ?? args[++i] ?? '';
      const eq = kv.indexOf('=');
      if (eq < 1) return `invalid value "${kv}" for flag -var: Variable "${kv}" must be given as name=value.\n`;
      vars[kv.slice(0, eq)] = kv.slice(eq + 1);
    } else if (f) {
      const file = f[1] ?? args[++i] ?? '';
      let text: string;
      try {
        text = ctx.vfs.readFile(ctx.resolve(file));
      } catch {
        try {
          text = ctx.vfs.readFile(joinPath(dir, file));
        } catch {
          return `Error: Failed to read variables file\n\nGiven variables file ${file} does not exist.\n`;
        }
      }
      for (const line of text.split('\n')) {
        const mm = /^\s*(\w+)\s*=\s*"?([^"]*)"?\s*$/.exec(line);
        if (mm) vars[mm[1]] = mm[2];
      }
    } else rest.push(a);
  }
  return { vars, rest };
}

function load(ctx: CommandContext, args: string[]): { t: Template; dir: string; vars: Record<string, string>; flags: string[] } | number {
  const files0 = args.filter((a) => !a.startsWith('-'));
  const read = readTemplate(ctx, files0[files0.length - 1]);
  if (typeof read === 'string') {
    ctx.err(read);
    return 1;
  }
  const v = parseVars(ctx, args.filter((a) => a !== files0[files0.length - 1]), read.dir);
  if (typeof v === 'string') {
    ctx.err(v);
    return 1;
  }
  try {
    return { t: loadTemplate(read.files), dir: read.dir, vars: v.vars, flags: v.rest };
  } catch (e) {
    if (e instanceof PackerError) {
      ctx.err(e.render());
      return 1;
    }
    throw e;
  }
}

interface SourceCfg {
  key: string;
  amiName: string;
  instanceType: string;
  region: string;
  sourceAmi: string;
  sshUsername: string;
  tags: Record<string, string>;
  forceDeregister: boolean;
}

function sourceConfig(ctx: CommandContext, t: Template, key: string, ev: ReturnType<typeof evaluateTemplate>, caller: () => Caller): SourceCfg {
  const s = t.sources[key];
  const ctxName = `source "${s.type}" "${s.name}"`;
  const get = (n: string) => attr(ev, s.body, n, t, s.file, ctxName);
  const errors: string[] = [];
  const amiName = get('ami_name');
  if (!amiName) errors.push('* ami_name must be specified');
  else if (String(amiName).length < 3 || String(amiName).length > 128) errors.push('* ami_name must be between 3 and 128 characters long');
  else if (!/^[\w()[\]./'@-]+$/.test(legacy(String(amiName), ctx.state.clock))) errors.push(`* AMIName should only contain alphanumeric characters, parentheses (()), square brackets ([]), spaces ( ), periods (.), slashes (/), dashes (-), single quotes ('), at-signs (@), or underscores(_). You can use the \`clean_resource_name\` template filter to automatically clean your ami name.`);
  if (!get('instance_type')) errors.push('* An instance_type must be specified');
  if (!get('ssh_username')) errors.push('* An ssh_username must be specified\n  Note: some builders used to default ssh_username to "root".');
  const region = get('region') as string | undefined;
  if (!region) errors.push('* region is required');
  let sourceAmi = get('source_ami') as string | undefined;
  const filter = s.body.blocks.find((b) => b.type === 'source_ami_filter');
  if (!sourceAmi && !filter) errors.push('* A source_ami or source_ami_filter must be specified');
  if (errors.length) throw new PackerError(`${errors.length} error(s) occurred:\n\n${errors.join('\n')}`, '');
  if (!sourceAmi && filter) {
    const filters = (attr(ev, filter.body, 'filters', t, s.file, ctxName) ?? {}) as Record<string, string>;
    const owners = (attr(ev, filter.body, 'owners', t, s.file, ctxName) ?? []) as string[];
    const c = caller();
    const nameRe = filters.name ? new RegExp('^' + filters.name.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.') + '$') : /.*/;
    const all = [...Object.keys(AMIS), ...customImages(c.aws).filter((i) => i.region === c.region).map((i) => i.id)].map((id) => imageInfo(c.aws, id, AMIS)!);
    const match = all
      .filter((i) => nameRe.test(i.name) && (!owners.length || owners.some((o) => (o === 'self' ? !i.public : o === i.ownerId || (o === 'amazon' && i.public)))))
      .sort((a, b) => b.created.localeCompare(a.created));
    if (!match.length) throw new PackerError('Datasource.Execute failed: No AMI was found matching filters', 'Please check your source_ami_filter.');
    sourceAmi = match[0].id;
  }
  return {
    key,
    amiName: legacy(String(amiName), ctx.state.clock),
    instanceType: String(get('instance_type')),
    region: region!,
    sourceAmi: sourceAmi!,
    sshUsername: String(get('ssh_username')),
    tags: (get('tags') ?? {}) as Record<string, string>,
    forceDeregister: get('force_deregister') === true,
  };
}

function elapsed(ms: number): string {
  const s = Math.round(ms / 1000);
  const m = Math.floor(s / 60);
  return `${m ? `${m} minute${m === 1 ? '' : 's'} ` : ''}${s % 60} seconds`;
}

function build(ctx: CommandContext, args: string[]): number {
  const l = load(ctx, args);
  if (typeof l === 'number') return l;
  const { t, dir, vars } = l;
  if (t.plugins.length && !pluginInstalled(ctx)) {
    ctx.err(`Error: Missing plugins\n\nThe following plugins are required, but not installed:\n\n${t.plugins.map((p) => `${p.source} ${p.version}`).join('\n')}\n\nDid you run packer init for this project ?\n\n`);
    return 1;
  }
  const readLocal = (p: string) => {
    try {
      return ctx.vfs.readFile(p.startsWith('/') ? p : joinPath(dir, p));
    } catch {
      return null;
    }
  };
  const start = ctx.state.clock;
  let ev;
  try {
    ev = evaluateTemplate(t, vars, start, readLocal);
  } catch (e) {
    if (e instanceof PackerError) {
      ctx.err(e.render());
      return 1;
    }
    throw e;
  }
  const only = l.flags.find((f) => f.startsWith('-only='))?.slice(6);
  const keys = t.builds.flatMap((b) => b.sources.map((s) => ({ b, s }))).filter(({ s }) => !only || only.split(',').includes(s));
  if (!keys.length) {
    ctx.err('Error: No builds defined in the template\n');
    return 1;
  }
  let failed: { key: string; msg: string }[] = [];
  const artifacts: { key: string; region: string; ami: string }[] = [];
  const caller = (region?: string) => callerFor(ctx, { dryRun: false, region } as Parameters<typeof callerFor>[1], 'ec2', 'RunInstances');
  for (const { b, s } of keys) {
    const src = t.sources[s];
    if (!src) {
      ctx.err(`Error: Unknown source ${s}\n\nKnown: [${Object.keys(t.sources).join(', ')}]\n\n`);
      return 1;
    }
    let cfg: SourceCfg;
    let c: Caller;
    try {
      c = caller(String(attr(ev, src.body, 'region', t, src.file, '') ?? 'us-east-1'));
      cfg = sourceConfig(ctx, t, s, ev, () => c);
    } catch (e) {
      if (e instanceof PackerError) {
        ctx.err(e.summary.includes('error(s) occurred') ? `Error: ${e.summary}\n\n` : e.render());
        return 1;
      }
      if (e instanceof AwsError || (e as Error).message?.includes('credentials')) {
        ctx.err(`Error: ${(e as Error).message.trim() || 'No valid credential sources found'}\n\n`);
        return 1;
      }
      throw e;
    }
    const n = `amazon-ebs.${src.name}`;
    const say = (t2: string) => ctx.out(`==> ${n}: ${t2}\n`);
    const info = (t2: string) => ctx.out(`    ${n}: ${t2}\n`);
    ctx.out(`${n}: output will be in this color.\n\n`);
    say('Prevalidating any provided VPC information');
    say(`Prevalidating AMI Name: ${cfg.amiName}`);
    const clash = customImages(c.aws).find((i) => i.name === cfg.amiName && i.region === c.region);
    if (clash && !cfg.forceDeregister) {
      const msg = `Error: AMI Name: '${cfg.amiName}' is used by an existing AMI: ${clash.id}`;
      ctx.out(`Build '${n}' errored after ${elapsed(1000)}: ${msg}\n\n==> Wait completed after ${elapsed(1000)}\n\n`);
      failed.push({ key: n, msg });
      continue;
    }
    info(`Found Image ID: ${cfg.sourceAmi}`);
    say(`Creating temporary keypair: packer_${b.block.pos.line}${start.toString(16).slice(-8)}`);
    say('Creating temporary security group for this instance: packer_' + start.toString(16).slice(-8));
    say('Authorizing access to port 22 from [0.0.0.0/0] in the temporary security groups...');
    say('Launching a source AWS instance...');
    let inst;
    try {
      [inst] = runInstances(c, { ami: cfg.sourceAmi, type: cfg.instanceType, publicIp: true, tags: { Name: 'Packer Builder' } });
    } catch (e) {
      if (!(e instanceof AwsError)) throw e;
      const msg = `Error launching source instance: ${e.code}: ${e.message}`;
      ctx.out(`==> ${n}: ${msg}\nBuild '${n}' errored after ${elapsed(2000)}: ${msg}\n\n`);
      failed.push({ key: n, msg });
      continue;
    }
    ctx.state.clock += 30_000;
    inst.state = 'running';
    info(`Instance ID: ${inst.id}`);
    say(`Waiting for instance (${inst.id}) to become ready...`);
    say(`Using SSH communicator to connect: ${inst.publicIp}`);
    say('Waiting for SSH to become available...');
    say('Connected to SSH!');
    const m = ctx.state.machines![inst.machine];
    m.user = cfg.sshUsername;
    m.cwd = `/home/${cfg.sshUsername}`;
    m.vars = { ...m.vars, USER: cfg.sshUsername, HOME: `/home/${cfg.sshUsername}` };
    const sh = machineShell(m);
    let error: string | null = null;
    for (const p of b.provisioners) {
      const kind = p.labels[0];
      const get = (name: string) => attr(ev, p.body, name, t, b.file, `provisioner "${kind}"`);
      if (kind === 'shell') {
        const env = ((get('environment_vars') ?? []) as string[]).map((e) => e.replace(/^(\w+)=(.*)$/, (_x, k: string, v: string) => `${k}='${v.replace(/'/g, "'\\''")}'`)).join(' ');
        const scripts = get('script') ? [String(get('script'))] : ((get('scripts') ?? []) as string[]);
        const bodies: { label: string; lines: string[] }[] = scripts.map((sc) => ({ label: sc, lines: (readLocal(sc) ?? '').split('\n') }));
        if (get('inline')) bodies.unshift({ label: `/tmp/packer-shell${String(start).slice(-10)}`, lines: get('inline') as string[] });
        for (const body of bodies) {
          if (body.label !== `/tmp/packer-shell${String(start).slice(-10)}` && readLocal(body.label) === null) {
            error = `Error stat'ing script file: stat ${body.label}: no such file or directory`;
            break;
          }
          say(`Provisioning with shell script: ${body.label}`);
          for (const line of body.lines) {
            if (!line.trim() || line.trim().startsWith('#')) continue;
            const r = sh.run(env ? `export ${env}; ${line}` : line);
            for (const out of r.output.map((o) => o.text).join('').split('\n').filter(Boolean)) info(out);
            if (r.exitCode !== 0) {
              error = `Script exited with non-zero exit status: ${r.exitCode}. Allowed exit codes are: [0]`;
              break;
            }
          }
          if (error) break;
        }
      } else if (kind === 'file') {
        const source = String(get('source') ?? '');
        const dest = String(get('destination') ?? '');
        const content = get('content') as string | undefined;
        const text = content ?? readLocal(source);
        say(`Uploading ${content !== undefined ? 'content' : source} => ${dest}`);
        if (text === null) error = `Error stat'ing file: stat ${source}: no such file or directory`;
        else {
          const r = sh.run(`cat > ${dest}`, text);
          if (r.exitCode !== 0) error = `Upload failed: scp: ${dest}: Permission denied`;
        }
      } else error = `opsipelago: the ${kind} provisioner is not simulated (shell, file)`;
      if (error) break;
    }
    if (error) {
      say('Provisioning step had errors: Running the cleanup provisioner, if present...');
      say('Terminating the source AWS instance...');
      setInstanceState(c, [inst.id], 'terminate');
      say('Cleaning up any extra volumes...');
      say('No volumes to clean up, skipping');
      say('Deleting temporary security group...');
      say('Deleting temporary keypair...');
      ctx.state.clock += 60_000;
      ctx.out(`Build '${n}' errored after ${elapsed(ctx.state.clock - start)}: ${error}\n\n==> Wait completed after ${elapsed(ctx.state.clock - start)}\n\n`);
      failed.push({ key: n, msg: error });
      continue;
    }
    say('Stopping the source instance...');
    info('Stopping instance');
    say('Waiting for the instance to stop...');
    setInstanceState(c, [inst.id], 'stop');
    if (clash) {
      say(`Deregistered AMI id: ${clash.id}`);
      c.aws.images = customImages(c.aws).filter((i) => i !== clash);
    }
    const id = newId(c.aws, 'ami');
    say(`Creating AMI ${cfg.amiName} from instance ${inst.id}`);
    info(`AMI: ${id}`);
    say('Waiting for AMI to become ready...');
    customImages(c.aws).push({ id, name: cfg.amiName, description: '', created: ctx.state.clock, region: c.region, sourceAmi: cfg.sourceAmi, user: cfg.sshUsername, tags: { ...cfg.tags }, snapshot: snapshotMachine(m) });
    if (Object.keys(cfg.tags).length) {
      say(`Adding tags to AMI (${id})...`);
      say('Creating AMI tags');
      for (const [k, v] of Object.entries(cfg.tags)) info(`Adding tag: "${k}": "${v}"`);
    }
    say('Terminating the source AWS instance...');
    setInstanceState(c, [inst.id], 'terminate');
    say('Cleaning up any extra volumes...');
    say('No volumes to clean up, skipping');
    say('Deleting temporary security group...');
    say('Deleting temporary keypair...');
    ctx.state.clock += 210_000;
    for (const pp of b.postProcessors) {
      if (pp.labels[0] !== 'manifest') continue;
      const out = String(attr(ev, pp.body, 'output', t, b.file, 'post-processor "manifest"') ?? 'packer-manifest.json');
      const path = out.startsWith('/') ? out : joinPath(ctx.state.cwd, out);
      let manifest: { builds: unknown[]; last_run_uuid: string } = { builds: [], last_run_uuid: '' };
      try {
        manifest = JSON.parse(ctx.vfs.readFile(path));
      } catch {
        /* new manifest */
      }
      const uuid = `${id.slice(4, 12)}-${id.slice(12, 16)}-4${id.slice(17, 20)}-a${id.slice(1, 4)}-${start.toString(16).padStart(12, '0').slice(-12)}`;
      manifest.builds.push({ name: src.name, builder_type: 'amazon-ebs', build_time: Math.floor(ctx.state.clock / 1000), files: null, artifact_id: `${c.region}:${id}`, packer_run_uuid: uuid, custom_data: null });
      manifest.last_run_uuid = uuid;
      ctx.vfs.writeFile(path, JSON.stringify(manifest, null, 2) + '\n');
      say(`Running post-processor:  (type manifest)`);
    }
    ctx.out(`Build '${n}' finished after ${elapsed(ctx.state.clock - start)}.\n\n==> Wait completed after ${elapsed(ctx.state.clock - start)}\n\n`);
    artifacts.push({ key: n, region: c.region, ami: id });
  }
  if (failed.length) {
    ctx.out(`==> Some builds didn't complete successfully and had errors:\n${failed.map((f) => `--> ${f.key}: ${f.msg}`).join('\n')}\n\n`);
  }
  if (artifacts.length) ctx.out(`==> Builds finished. The artifacts of successful builds are:\n${artifacts.map((a) => `--> ${a.key}: AMIs were created:\n${a.region}: ${a.ami}\n`).join('\n')}\n`);
  else ctx.out('==> Builds finished but no artifacts were created.\n');
  failed = failed.filter(Boolean);
  return failed.length ? 1 : 0;
}

export const packer: CommandDef = {
  name: 'packer',
  summary: 'build machine images (amazon-ebs) from HCL templates',
  run(ctx) {
    const [cmd, ...rest] = ctx.args;
    switch (cmd) {
      case 'version':
      case '--version':
      case '-v':
        ctx.out(`Packer v${PACKER_VERSION}\n`);
        return 0;
      case 'init': {
        const l = load(ctx, rest);
        if (typeof l === 'number') return l;
        if (!l.t.plugins.length) {
          ctx.out('No plugins requirement found, make sure you reference a Packer config\ncontaining a packer.required_plugins block. See\nhttps://www.packer.io/docs/templates/hcl_templates/blocks/packer\nfor more info.\n');
          return 0;
        }
        const unknown = l.t.plugins.find((p) => p.source !== PLUGIN.source);
        if (unknown) {
          ctx.err(`Failed getting the "${unknown.source}" plugin:\nopsipelago: only ${PLUGIN.source} is available offline\n`);
          return 1;
        }
        if (pluginInstalled(ctx)) return 0;
        const d = pluginDir(ctx);
        ctx.vfs.mkdir(d, { parents: true });
        ctx.vfs.writeFile(`${d}/packer-plugin-amazon_v${PLUGIN.version}_x5.0_linux_amd64`, '\x7fELF packer-plugin-amazon\n');
        ctx.out(`Installed plugin ${PLUGIN.source} v${PLUGIN.version} in "${d}/packer-plugin-amazon_v${PLUGIN.version}_x5.0_linux_amd64"\n`);
        return 0;
      }
      case 'validate': {
        const l = load(ctx, rest);
        if (typeof l === 'number') return l;
        try {
          const ev = evaluateTemplate(l.t, l.vars, ctx.state.clock, () => null);
          for (const key of Object.keys(l.t.sources)) {
            const s = l.t.sources[key];
            for (const n of ['ami_name', 'instance_type', 'ssh_username', 'region']) attr(ev, s.body, n, l.t, s.file, `source "${s.type}" "${s.name}"`);
            const missing = ['ami_name', 'instance_type', 'ssh_username', 'region'].filter((n) => !s.body.attrs.some((a) => a.name === n));
            if (!s.body.attrs.some((a) => a.name === 'source_ami') && !s.body.blocks.some((b) => b.type === 'source_ami_filter')) missing.push('source_ami');
            if (missing.length) {
              ctx.err(`Error: ${missing.length} error(s) occurred:\n\n${missing.map((m) => (m === 'source_ami' ? '* A source_ami or source_ami_filter must be specified' : m === 'ssh_username' ? '* An ssh_username must be specified\n  Note: some builders used to default ssh_username to "root".' : m === 'instance_type' ? '* An instance_type must be specified' : `* ${m} must be specified`)).join('\n')}\n\n  on ${s.file} line ${s.block.pos.line}:\n  (source code not available)\n\n`);
              return 1;
            }
          }
          for (const b of l.t.builds) {
            for (const s of b.sources) {
              if (!l.t.sources[s]) {
                ctx.err(`Error: Unknown source ${s}\n\n  on ${b.file} line ${b.block.pos.line}:\n  (source code not available)\n\nKnown: [${Object.keys(l.t.sources).map((k) => `source.${k}`).join(', ')}]\n\n`);
                return 1;
              }
            }
          }
        } catch (e) {
          if (e instanceof PackerError) {
            ctx.err(e.render());
            return 1;
          }
          throw e;
        }
        ctx.out('The configuration is valid.\n');
        return 0;
      }
      case 'fmt': {
        const files = rest.filter((a) => !a.startsWith('-'));
        const check = rest.includes('-check');
        const r = readTemplate(ctx, files[0]);
        if (typeof r === 'string') {
          ctx.err(r);
          return 1;
        }
        let changed = false;
        for (const f of r.files) {
          const formatted = formatHcl(f.text);
          if (formatted === f.text) continue;
          changed = true;
          ctx.out(`${f.name}\n`);
          if (!check) ctx.vfs.writeFile(joinPath(r.dir, f.name.split('/').pop()!), formatted);
        }
        return check && changed ? 3 : 0;
      }
      case 'build':
        return build(ctx, rest);
      case undefined:
        ctx.err('Usage: packer [--version] [--help] <command> [<args>]\n\nAvailable commands are:\n    build           build image(s) from template\n    fmt             Rewrites HCL2 config files to canonical format\n    init            Install missing plugins or upgrade plugins\n    validate        check that a template is valid\n    version         Prints the Packer version\n');
        return 127;
    }
    ctx.err(`opsipelago: packer ${cmd} is not simulated (init, validate, fmt, build, version)\n`);
    return 1;
  },
};
