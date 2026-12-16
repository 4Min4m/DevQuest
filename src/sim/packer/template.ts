/** Packer HCL2 templates: *.pkr.hcl files with variables, locals, sources and builds (using the Terraform HCL parser). */
import { Attr, Block, Body, Expr, HclError, parseHcl, Pos } from '../terraform/hcl';
import { EvalError, evaluate, Scope, unwrap } from '../terraform/eval';
import { functions } from '../terraform/functions';

export class PackerError extends Error {
  constructor(
    public summary: string,
    public detail: string,
    public where?: { file: string; line: number; context?: string; text?: string },
  ) {
    super(summary);
  }
  render(): string {
    const at = this.where ? `\n  on ${this.where.file} line ${this.where.line}${this.where.context ? `, in ${this.where.context}` : ''}:\n${this.where.text !== undefined ? `  ${this.where.line}: ${this.where.text}\n` : '  (source code not available)\n'}` : '';
    return `Error: ${this.summary}\n${at}\n${this.detail}\n\n`;
  }
}

export interface FileSrc {
  name: string;
  text: string;
}

export interface Template {
  files: FileSrc[];
  plugins: { name: string; source: string; version: string }[];
  variables: Record<string, { default?: Expr; block: Block; file: string }>;
  locals: { attr: Attr; file: string }[];
  sources: Record<string, { type: string; name: string; body: Body; block: Block; file: string }>;
  builds: { block: Block; file: string; sources: string[]; provisioners: Block[]; postProcessors: Block[] }[];
}

const AMAZON_EBS_ARGS = new Set(['ami_name', 'ami_description', 'instance_type', 'region', 'source_ami', 'ssh_username', 'tags', 'run_tags', 'force_deregister', 'force_delete_snapshot', 'vpc_id', 'subnet_id', 'associate_public_ip_address', 'ami_regions', 'communicator', 'profile', 'skip_create_ami', 'ssh_timeout', 'encrypt_boot', 'ami_users', 'snapshot_tags']);
const AMAZON_EBS_BLOCKS = new Set(['source_ami_filter', 'launch_block_device_mappings', 'aws_polling']);

function lineText(file: FileSrc | undefined, pos: Pos): string | undefined {
  return file?.text.split('\n')[pos.line - 1];
}

export function loadTemplate(files: FileSrc[]): Template {
  const t: Template = { files, plugins: [], variables: {}, locals: [], sources: {}, builds: [] };
  for (const f of files) {
    let body: Body;
    try {
      body = parseHcl(f.text, f.name);
    } catch (e) {
      if (e instanceof HclError) throw new PackerError(e.summary, e.detail, { file: f.name, line: e.pos.line, text: lineText(f, e.pos) });
      throw e;
    }
    for (const b of body.blocks) {
      const where = { file: f.name, line: b.pos.line, text: lineText(f, b.pos) };
      switch (b.type) {
        case 'packer':
          for (const rp of b.body.blocks.filter((x) => x.type === 'required_plugins')) {
            for (const a of rp.body.attrs) {
              const v = unwrap(evaluate(a.expr, { root: () => undefined })) as Record<string, string>;
              t.plugins.push({ name: a.name, source: v.source ?? '', version: v.version ?? '' });
            }
          }
          break;
        case 'variable': {
          const name = b.labels[0];
          if (t.variables[name]) throw new PackerError('Duplicate variable', `Duplicate ${name} variable definition found.`, where);
          t.variables[name] = { default: b.body.attrs.find((a) => a.name === 'default')?.expr, block: b, file: f.name };
          break;
        }
        case 'locals':
          for (const a of b.body.attrs) t.locals.push({ attr: a, file: f.name });
          break;
        case 'source': {
          const [type, name] = b.labels;
          if (type !== 'amazon-ebs') throw new PackerError('Unknown source type ' + type, `opsipelago: only the amazon-ebs builder is simulated.`, where);
          for (const a of b.body.attrs) {
            if (!AMAZON_EBS_ARGS.has(a.name)) throw new PackerError('Unsupported argument', `An argument named "${a.name}" is not expected here.`, { file: f.name, line: a.pos.line, context: `source "${type}" "${name}"`, text: lineText(f, a.pos) });
          }
          for (const bl of b.body.blocks) {
            if (!AMAZON_EBS_BLOCKS.has(bl.type)) throw new PackerError('Unsupported block type', `Blocks of type "${bl.type}" are not expected here.`, { file: f.name, line: bl.pos.line, context: `source "${type}" "${name}"`, text: lineText(f, bl.pos) });
          }
          t.sources[`${type}.${name}`] = { type, name, body: b.body, block: b, file: f.name };
          break;
        }
        case 'build': {
          const srcAttr = b.body.attrs.find((a) => a.name === 'sources');
          const list = srcAttr ? (unwrap(evaluate(srcAttr.expr, { root: () => undefined })) as string[]) : [];
          t.builds.push({ block: b, file: f.name, sources: list.map((s) => s.replace(/^source\./, '')), provisioners: b.body.blocks.filter((x) => x.type === 'provisioner'), postProcessors: b.body.blocks.filter((x) => x.type === 'post-processor') });
          break;
        }
        default:
          throw new PackerError('Unsupported block type', `Blocks of type "${b.type}" are not expected here.`, where);
      }
    }
  }
  return t;
}

/** Packer's extra functions, with times taken from the simulated clock. */
export function packerFunctions(now: number, readFile: (p: string) => string | null): Scope['fn'] {
  const base = functions(readFile, (text) => text) as NonNullable<Scope['fn']>;
  const iso = new Date(now).toISOString().replace(/\.\d+Z$/, 'Z');
  return {
    ...base,
    timestamp: () => iso,
    regex_replace: ([s, re, repl]) => String(s).replace(new RegExp(String(re), 'g'), String(repl)),
    formatdate: ([fmt, ts]) => {
      const d = new Date(String(ts));
      const p = (n: number) => String(n).padStart(2, '0');
      return String(fmt)
        .replace('YYYY', String(d.getUTCFullYear()))
        .replace('MM', p(d.getUTCMonth() + 1))
        .replace('DD', p(d.getUTCDate()))
        .replace('hh', p(d.getUTCHours()))
        .replace('mm', p(d.getUTCMinutes()))
        .replace('ss', p(d.getUTCSeconds()));
    },
  };
}

export interface Evaluated {
  vars: Record<string, unknown>;
  locals: Record<string, unknown>;
  scope: Scope;
}

/** Resolve variables (-var, -var-file, PKR_VAR_*, defaults) and locals. */
export function evaluateTemplate(t: Template, given: Record<string, string>, now: number, readFile: (p: string) => string | null): Evaluated {
  const fn = packerFunctions(now, readFile);
  const vars: Record<string, unknown> = {};
  const locals: Record<string, unknown> = {};
  const scope: Scope = {
    fn,
    root: (name, e) => {
      if (name === 'var') return vars;
      if (name === 'local') return locals;
      throw new EvalError('Unsupported attribute', `opsipelago: "${name}" references are not simulated in Packer templates (use var.* or local.*)`, e.pos);
    },
  };
  for (const [name, v] of Object.entries(t.variables)) {
    if (name in given) vars[name] = given[name];
    else if (v.default) vars[name] = unwrap(evaluate(v.default, scope));
  }
  for (const name of Object.keys(given)) {
    if (!t.variables[name]) throw new PackerError('Undefined -var variable', `A "${name}" variable was passed in but was not found in known variables. To declare variable "${name}", place this block in one of your .pkr.hcl files, such as variables.pkr.hcl\n\nvariable "${name}" {\n  type    = string\n  default = null\n\n}`);
  }
  // Locals may reference each other: evaluate until nothing changes.
  for (let round = 0; round < 5; round++) {
    for (const { attr } of t.locals) {
      try {
        locals[attr.name] = unwrap(evaluate(attr.expr, scope));
      } catch {
        /* retry next round */
      }
    }
  }
  return { vars, locals, scope };
}

export function attr(ev: Evaluated, body: Body, name: string, t: Template, file: string, context: string): unknown {
  const a = body.attrs.find((x) => x.name === name);
  if (!a) return undefined;
  try {
    return unwrap(evaluate(a.expr, ev.scope));
  } catch (e) {
    if (e instanceof EvalError) {
      const ref = /var\.(\w+)/.exec(a.line);
      if (ref && !(ref[1] in ev.vars) && t.variables[ref[1]]) {
        throw new PackerError(`Unset variable "${ref[1]}"`, 'A used variable must be set or have a default value; see https://packer.io/docs/templates/hcl_templates/syntax for details.', { file: t.variables[ref[1]].file, line: t.variables[ref[1]].block.pos.line, text: t.variables[ref[1]].block.line });
      }
      throw new PackerError(e.summary, e.detail, { file, line: a.pos.line, context, text: a.line });
    }
    throw e;
  }
}

/** Legacy {{timestamp}} / {{isotime}} placeholders still found in ami_name. */
export function legacy(s: string, now: number): string {
  return s.replace(/\{\{\s*timestamp\s*\}\}/g, String(Math.floor(now / 1000))).replace(/\{\{\s*isotime\s*(`[^`]*`)?\s*\}\}/g, new Date(now).toISOString());
}
