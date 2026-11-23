/**
 * Falco rules: YAML files of lists, macros and rules; conditions in Falco's filter language
 * (`and or not`, `= != < <= > >=`, `in`, `contains`, `icontains`, `startswith`, `endswith`, `pmatch`,
 * `exists`, `glob`), outputs with %field placeholders. Later files override earlier ones: a rule,
 * macro or list with the same name replaces it, `append: true` extends it, `override:` picks fields.
 */
import { parse as parseYaml } from 'yaml';

export interface FalcoEvent {
  time: number;
  type: 'execve' | 'openat';
  proc: { name: string; cmdline: string; args: string; exepath: string; pname: string; tty: number; pid: number };
  user: { name: string; uid: number };
  fd?: { name: string; write: boolean };
  container?: { id: string; name: string; image: string; tag: string; pod: string; ns: string };
}

export interface RuleDef {
  rule: string;
  desc?: string;
  condition: string;
  output: string;
  priority: string;
  enabled?: boolean;
  tags?: string[];
}

export interface RuleSet {
  lists: Record<string, string[]>;
  macros: Record<string, string>;
  rules: RuleDef[];
}

export class FalcoLoadError extends Error {
  constructor(public file: string, public detail: string, public item?: string) {
    super(detail);
  }
}

export const PRIORITIES = ['EMERGENCY', 'ALERT', 'CRITICAL', 'ERROR', 'WARNING', 'NOTICE', 'INFORMATIONAL', 'DEBUG'];
export const normPriority = (p: string) => {
  const u = p.toUpperCase();
  return u === 'INFO' ? 'INFORMATIONAL' : u;
};

/** Merge one rules file into the set. */
export function loadRules(set: RuleSet, file: string, text: string): void {
  let doc: unknown;
  try {
    doc = parseYaml(text);
  } catch (e) {
    throw new FalcoLoadError(file, `LOAD_ERR_YAML_PARSE (Error parsing YAML): ${(e as Error).message.split('\n')[0]}`);
  }
  if (doc === null || doc === undefined) return;
  if (!Array.isArray(doc)) throw new FalcoLoadError(file, 'LOAD_ERR_YAML_VALIDATE (Error validating internal structure of YAML file): Rules content is not yaml array of objects');
  for (const item of doc as Record<string, unknown>[]) {
    if (!item || typeof item !== 'object') continue;
    const over = (item.override ?? {}) as Record<string, string>;
    const append = item.append === true;
    if ('required_engine_version' in item || 'required_plugin_versions' in item) continue;
    if (typeof item.list === 'string') {
      const items = ((item.items as unknown[]) ?? []).map(String);
      set.lists[item.list] = append || over.items === 'append' ? [...(set.lists[item.list] ?? []), ...items] : items;
    } else if (typeof item.macro === 'string') {
      const cond = String(item.condition ?? '');
      set.macros[item.macro] = append || over.condition === 'append' ? `${set.macros[item.macro] ?? ''} ${cond}` : cond;
    } else if (typeof item.rule === 'string') {
      const name = item.rule;
      const existing = set.rules.find((r) => r.rule === name);
      if (existing && (append || Object.keys(over).length || (item.condition === undefined && item.output === undefined))) {
        if (item.condition !== undefined) existing.condition = append || over.condition === 'append' ? `${existing.condition} ${item.condition}` : String(item.condition);
        if (item.output !== undefined) existing.output = append || over.output === 'append' ? `${existing.output} ${item.output}` : String(item.output);
        if (item.priority !== undefined) existing.priority = normPriority(String(item.priority));
        if (item.enabled !== undefined) existing.enabled = item.enabled !== false;
        if (item.desc !== undefined) existing.desc = String(item.desc);
        continue;
      }
      if ((append || Object.keys(over).length) && !existing) throw new FalcoLoadError(file, `LOAD_ERR_VALIDATE (Error validating rule/macro/enable/exception objects): Rule has 'append' key or 'override' key but no rule by that name already exists`, `rule '${name}'`);
      for (const key of ['condition', 'output', 'priority'] as const) if (item[key] === undefined) throw new FalcoLoadError(file, `LOAD_ERR_YAML_VALIDATE (Error validating internal structure of YAML file): Item has no mapping for key '${key}'`, `rule '${name}'`);
      const prio = normPriority(String(item.priority));
      if (!PRIORITIES.includes(prio)) throw new FalcoLoadError(file, `LOAD_ERR_VALIDATE (Error validating rule/macro/enable/exception objects): Invalid priority`, `rule '${name}'`);
      const def: RuleDef = { rule: name, desc: item.desc as string | undefined, condition: String(item.condition), output: String(item.output).trim(), priority: prio, enabled: item.enabled !== false, tags: item.tags as string[] | undefined };
      if (existing) Object.assign(existing, def);
      else set.rules.push(def);
    }
  }
}

// ------------------------------------------------------------------ conditions

type Cond =
  | { t: 'and' | 'or'; l: Cond; r: Cond }
  | { t: 'not'; c: Cond }
  | { t: 'cmp'; field: string; op: string; values: string[] }
  | { t: 'exists'; field: string };

const FIELDS = new Set([
  'evt.type', 'evt.dir', 'evt.time', 'evt.is_open_read', 'evt.is_open_write', 'evt.arg.flags',
  'proc.name', 'proc.cmdline', 'proc.args', 'proc.exepath', 'proc.exe', 'proc.pname', 'proc.aname', 'proc.tty', 'proc.pid', 'proc.vpid',
  'user.name', 'user.uid', 'user.loginuid',
  'fd.name', 'fd.directory', 'fd.filename', 'fd.typechar', 'fd.num',
  'container.id', 'container.name', 'container.image', 'container.image.repository', 'container.image.tag', 'container.info',
  'k8s.pod.name', 'k8s.ns.name',
]);
const OPS = ['=', '!=', '<=', '>=', '<', '>', 'in', 'contains', 'icontains', 'startswith', 'endswith', 'pmatch', 'glob', 'intersects'];

function lex(src: string): string[] {
  const out: string[] = [];
  let i = 0;
  while (i < src.length) {
    const c = src[i];
    if (/\s/.test(c)) i++;
    else if (c === '(' || c === ')' || c === ',') out.push(src[i++]);
    else if (c === '"' || c === "'") {
      let j = i + 1;
      while (j < src.length && src[j] !== c) j++;
      out.push('\u0000' + src.slice(i + 1, j));
      i = j + 1;
    } else if (/[!<>=]/.test(c)) {
      const two = src.slice(i, i + 2);
      if (['!=', '<=', '>='].includes(two)) {
        out.push(two);
        i += 2;
      } else {
        out.push(c);
        i++;
      }
    } else {
      let j = i;
      while (j < src.length && !/[\s(),!<>=]/.test(src[j])) j++;
      out.push(src.slice(i, j));
      i = j;
    }
  }
  return out;
}

/** Compile a condition with the set's macros and lists. Throws Error with Falco-like text. */
export function compile(cond: string, set: RuleSet, seen: string[] = []): Cond {
  const toks = lex(cond);
  let p = 0;
  const peek = () => toks[p];
  const or = (): Cond => {
    let l = and();
    while (peek() === 'or') {
      p++;
      l = { t: 'or', l, r: and() };
    }
    return l;
  };
  const and = (): Cond => {
    let l = not();
    while (peek() === 'and') {
      p++;
      l = { t: 'and', l, r: not() };
    }
    return l;
  };
  const value = (): string[] => {
    const v = toks[p++];
    if (v === undefined) throw new Error(`unexpected end of condition`);
    if (v.startsWith('\u0000')) return [v.slice(1)];
    if (set.lists[v]) return listValues(v);
    return [v];
  };
  const listValues = (name: string, depth = 0): string[] => {
    if (depth > 10) return [];
    return (set.lists[name] ?? []).flatMap((x) => (set.lists[x] ? listValues(x, depth + 1) : [x]));
  };
  const not = (): Cond => {
    if (peek() === 'not') {
      p++;
      return { t: 'not', c: not() };
    }
    if (peek() === '(') {
      p++;
      const c = or();
      if (toks[p++] !== ')') throw new Error(`unexpected token after '${toks[p - 2] ?? ''}', expecting ')'`);
      return c;
    }
    const name = toks[p++];
    if (name === undefined) throw new Error('unexpected end of condition');
    const op = peek();
    if (FIELDS.has(name) || /^[a-z]+\.[a-z_.]+(\[.*\])?$/.test(name)) {
      if (!FIELDS.has(name.replace(/\[.*\]$/, ''))) throw new Error(`filter_check called with nonexistent field ${name}`);
      if (op === 'exists') {
        p++;
        return { t: 'exists', field: name };
      }
      if (!OPS.includes(op)) throw new Error(`unexpected token after '${name}', expecting one of the comparison operators`);
      p++;
      if (op === 'in' || op === 'intersects' || op === 'pmatch') {
        if (toks[p] !== '(') throw new Error(`expected '(' after '${op}'`);
        p++;
        const values: string[] = [];
        while (toks[p] !== ')') {
          if (toks[p] === undefined) throw new Error("unexpected end of condition, expecting ')'");
          if (toks[p] === ',') {
            p++;
            continue;
          }
          values.push(...value());
        }
        p++;
        return { t: 'cmp', field: name, op, values };
      }
      return { t: 'cmp', field: name, op, values: value() };
    }
    if (set.macros[name] !== undefined) {
      if (seen.includes(name)) throw new Error(`macro '${name}' refers to itself`);
      return compile(set.macros[name], set, [...seen, name]);
    }
    throw new Error(`undefined macro '${name}' used in filter.`);
  };
  const c = or();
  if (p < toks.length) throw new Error(`unexpected token after '${toks[p - 1] ?? ''}', expecting 'or', 'and'`);
  return c;
}

// ------------------------------------------------------------------ evaluation

const two = (n: number) => String(n).padStart(2, '0');
export const evtTime = (t: number) => {
  const d = new Date(t);
  return `${two(d.getUTCHours())}:${two(d.getUTCMinutes())}:${two(d.getUTCSeconds())}.${String(d.getUTCMilliseconds()).padStart(3, '0')}${String((t * 7919) % 1000000).padStart(6, '0')}`;
};

export function field(ev: FalcoEvent, name: string): string | undefined {
  const c = ev.container;
  const dir = (p: string) => p.replace(/\/[^/]*$/, '') || '/';
  switch (name) {
    case 'evt.type':
      return ev.type;
    case 'evt.dir':
      return '<';
    case 'evt.time':
      return evtTime(ev.time);
    case 'evt.is_open_read':
      return ev.fd ? String(!ev.fd.write) : undefined;
    case 'evt.is_open_write':
      return ev.fd ? String(ev.fd.write) : undefined;
    case 'evt.arg.flags':
      return ev.fd ? (ev.fd.write ? 'O_WRONLY|O_CREAT|O_TRUNC' : 'O_RDONLY') : 'EXE_WRITABLE';
    case 'proc.name':
      return ev.proc.name;
    case 'proc.cmdline':
      return ev.proc.cmdline;
    case 'proc.args':
      return ev.proc.args;
    case 'proc.exepath':
    case 'proc.exe':
      return ev.proc.exepath;
    case 'proc.pname':
    case 'proc.aname':
      return ev.proc.pname;
    case 'proc.tty':
      return String(ev.proc.tty);
    case 'proc.pid':
    case 'proc.vpid':
      return String(ev.proc.pid);
    case 'user.name':
      return ev.user.name;
    case 'user.uid':
      return String(ev.user.uid);
    case 'user.loginuid':
      return '-1';
    case 'fd.name':
      return ev.fd?.name;
    case 'fd.directory':
      return ev.fd ? dir(ev.fd.name) : undefined;
    case 'fd.filename':
      return ev.fd?.name.split('/').pop();
    case 'fd.typechar':
      return ev.fd ? 'f' : undefined;
    case 'fd.num':
      return ev.fd ? '3' : undefined;
    case 'container.id':
      return c?.id ?? 'host';
    case 'container.name':
      return c?.name ?? 'host';
    case 'container.image':
      return c ? `${c.image}:${c.tag}` : undefined;
    case 'container.image.repository':
      return c?.image;
    case 'container.image.tag':
      return c?.tag;
    case 'container.info':
      return c ? `container_id=${c.id} container_name=${c.name}` : 'container_id=host container_name=host';
    case 'k8s.pod.name':
      return c?.pod;
    case 'k8s.ns.name':
      return c?.ns;
  }
  return undefined;
}

const glob = (pat: string, s: string) => new RegExp('^' + pat.replace(/[.+^${}()|\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.') + '$').test(s);

export function evaluate(c: Cond, ev: FalcoEvent): boolean {
  switch (c.t) {
    case 'and':
      return evaluate(c.l, ev) && evaluate(c.r, ev);
    case 'or':
      return evaluate(c.l, ev) || evaluate(c.r, ev);
    case 'not':
      return !evaluate(c.c, ev);
    case 'exists':
      return field(ev, c.field) !== undefined;
    case 'cmp': {
      const v = field(ev, c.field);
      if (v === undefined) return false;
      const x = c.values[0] ?? '';
      const num = (s: string) => Number(s);
      switch (c.op) {
        case '=':
          return v === x;
        case '!=':
          return v !== x;
        case '<':
          return num(v) < num(x);
        case '<=':
          return num(v) <= num(x);
        case '>':
          return num(v) > num(x);
        case '>=':
          return num(v) >= num(x);
        case 'in':
        case 'intersects':
          return c.values.includes(v);
        case 'contains':
          return v.includes(x);
        case 'icontains':
          return v.toLowerCase().includes(x.toLowerCase());
        case 'startswith':
          return v.startsWith(x);
        case 'endswith':
          return v.endsWith(x);
        case 'pmatch':
          return c.values.some((pre) => v === pre || v.startsWith(pre.endsWith('/') ? pre : pre + '/'));
        case 'glob':
          return glob(x, v);
      }
      return false;
    }
  }
}

/** Fill %field placeholders (unknown or missing fields print <NA>). */
export function formatOutput(output: string, ev: FalcoEvent): string {
  return output.replace(/%([a-z][\w.]*(?:\[[^\]]*\])?)/g, (_, f: string) => field(ev, f.replace(/\[.*\]$/, '')) ?? '<NA>').replace(/\s+/g, ' ').trim();
}
