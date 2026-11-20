/**
 * BIND configuration and zone files: `zone "x" { type master; file "..."; };` statements (with
 * `include`), and master files with $TTL/$ORIGIN, relative names, parentheses and the common record
 * types. Errors are worded like named-checkconf and named-checkzone.
 */
import type { DnsRecord, RecordType } from '../netsim/types';
import type { Vfs } from '../vfs/vfs';

export const NAMED_CONF = '/etc/bind/named.conf';

export interface ZoneDecl {
  name: string;
  type: string;
  file?: string;
  at: string;
}

/** Parse named.conf (following includes): the zones it declares, or the first error. */
export function parseNamedConf(vfs: Vfs, path = NAMED_CONF, depth = 0): { zones: ZoneDecl[]; errors: string[] } {
  const zones: ZoneDecl[] = [];
  const errors: string[] = [];
  if (!vfs.exists(path)) return { zones, errors: [`open: ${path}: file not found`] };
  const text = vfs.readFile(path).replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' '));
  const tokens: { t: string; line: number }[] = [];
  text.split('\n').forEach((raw, i) => {
    const line = raw.replace(/(\/\/|#).*$/, '');
    for (const m of line.matchAll(/"[^"]*"|[{};]|[^\s{};"]+/g)) tokens.push({ t: m[0], line: i + 1 });
  });
  let pos = 0;
  const err = (line: number, msg: string) => errors.push(`${path}:${line}: ${msg}`);
  /** Skip a `{ ... };` block, checking that every statement inside ends with `;`. */
  const block = (): { body: { t: string; line: number }[][]; ok: boolean } => {
    const body: { t: string; line: number }[][] = [];
    let stmt: { t: string; line: number }[] = [];
    let depthHere = 0;
    for (; pos < tokens.length; pos++) {
      const tok = tokens[pos];
      if (tok.t === '{') depthHere++;
      if (tok.t === '}') {
        if (depthHere === 0) {
          if (stmt.length) {
            err(tok.line, "missing ';' before '}'");
            return { body, ok: false };
          }
          pos++;
          return { body, ok: true };
        }
        depthHere--;
      }
      if (tok.t === ';' && depthHere === 0) {
        body.push(stmt);
        stmt = [];
      } else stmt.push(tok);
    }
    err(tokens[tokens.length - 1]?.line ?? 1, "unexpected end of input");
    return { body, ok: false };
  };
  const unquote = (s: string) => s.replace(/^"(.*)"$/, '$1');
  while (pos < tokens.length && !errors.length) {
    const tok = tokens[pos++];
    if (tok.t === 'include') {
      const file = tokens[pos++];
      if (tokens[pos]?.t !== ';') err(file?.line ?? tok.line, "missing ';' after include");
      pos++;
      if (file) {
        if (depth > 8) err(tok.line, 'include nesting too deep');
        const inner = parseNamedConf(vfs, unquote(file.t), depth + 1);
        zones.push(...inner.zones);
        errors.push(...inner.errors);
      }
      continue;
    }
    if (tok.t === 'zone') {
      const name = tokens[pos++];
      if (tokens[pos]?.t === 'IN' || tokens[pos]?.t === 'in') pos++;
      if (tokens[pos]?.t !== '{') {
        err(tokens[pos]?.line ?? tok.line, `missing '{' near '${tokens[pos]?.t ?? 'end of file'}'`);
        break;
      }
      pos++;
      const { body, ok } = block();
      if (!ok) break;
      if (tokens[pos]?.t !== ';') {
        err(tokens[pos - 1].line, "missing ';' before end of zone statement");
        break;
      }
      pos++;
      const decl: ZoneDecl = { name: unquote(name.t).replace(/\.$/, '').toLowerCase(), type: '', at: `${path}:${tok.line}` };
      for (const stmt of body) {
        const [key, value, extra] = stmt;
        if (!key) continue;
        if ((key.t === 'type' || key.t === 'file') && extra) {
          err(extra.line, `missing ';' before '${extra.t.replace(/^"(.*)"$/, '$1')}'`);
          break;
        }
        if (key.t === 'type') decl.type = value?.t ?? '';
        else if (key.t === 'file') decl.file = value ? unquote(value.t) : undefined;
        else if (!['allow-transfer', 'allow-query', 'also-notify', 'notify', 'masters', 'primaries', 'allow-update'].includes(key.t)) err(key.line, `unknown option '${key.t}'`);
      }
      if (errors.length) break;
      if (!['master', 'primary', 'slave', 'secondary', 'hint', 'forward'].includes(decl.type)) err(tok.line, `zone '${decl.name}': type not present`);
      else if ((decl.type === 'master' || decl.type === 'primary') && !decl.file) err(tok.line, `zone '${decl.name}': missing 'file' entry`);
      zones.push(decl);
      continue;
    }
    if (tok.t === 'options' || tok.t === 'logging' || tok.t === 'acl' || tok.t === 'controls' || tok.t === 'key') {
      while (pos < tokens.length && tokens[pos].t !== '{') pos++;
      pos++;
      if (!block().ok) break;
      if (tokens[pos]?.t === ';') pos++;
      else err(tokens[pos - 1].line, `missing ';' after '${tok.t}' block`);
      continue;
    }
    err(tok.line, `unknown option '${tok.t}'`);
  }
  return { zones, errors };
}

export interface Zone {
  name: string;
  serial: number;
  records: DnsRecord[];
}

const TYPES = new Set(['SOA', 'NS', 'A', 'AAAA', 'CNAME', 'MX', 'TXT', 'PTR', 'SRV', 'CAA']);
const DURATION = /^(\d+)([smhdw]?)$/i;
const seconds = (s: string): number | null => {
  const m = DURATION.exec(s);
  return m ? Number(m[1]) * ({ '': 1, s: 1, m: 60, h: 3600, d: 86400, w: 604800 } as Record<string, number>)[m[2].toLowerCase()] : null;
};

/** Parse a master file for `zone`. Errors use named-checkzone's wording. */
export function parseZone(text: string, zone: string, file: string): { zone?: Zone; errors: string[] } {
  const errors: string[] = [];
  let origin = zone.toLowerCase();
  let ttl: number | null = null;
  let last = origin;
  const records: (DnsRecord & { line: number })[] = [];
  let serial: number | null = null;
  let soaCount = 0;
  // Join parenthesised continuations, keeping the first line number.
  const lines: { text: string; line: number }[] = [];
  let open: { text: string; line: number } | null = null;
  text.split('\n').forEach((raw, i) => {
    const content = raw.replace(/;.*$/, (m, off: number) => (raw.slice(0, off).split('"').length % 2 === 0 ? m : ''));
    if (open) {
      open.text += ' ' + content;
      if (content.includes(')')) {
        lines.push({ text: open.text.replace(/[()]/g, ' '), line: open.line });
        open = null;
      }
      return;
    }
    if (content.includes('(') && !content.includes(')')) {
      open = { text: content, line: i + 1 };
      return;
    }
    lines.push({ text: content.replace(/[()]/g, ' '), line: i + 1 });
  });
  if (open) errors.push(`${file}:${(open as { line: number }).line}: unbalanced parentheses`);
  const abs = (name: string): string => {
    if (name === '@') return origin;
    if (name.endsWith('.')) return name.slice(0, -1).toLowerCase();
    return `${name}.${origin}`.toLowerCase();
  };
  for (const { text: l, line } of lines) {
    if (!l.trim()) continue;
    const words = l.match(/"[^"]*"|\S+/g) ?? [];
    if (words[0] === '$TTL') {
      const v = seconds(words[1] ?? '');
      if (v === null) errors.push(`${file}:${line}: $TTL: bad ttl`);
      else ttl = v;
      continue;
    }
    if (words[0] === '$ORIGIN') {
      origin = abs(words[1] ?? '@');
      continue;
    }
    if (words[0]?.startsWith('$')) {
      errors.push(`${file}:${line}: unknown $ directive '${words[0]}'`);
      continue;
    }
    let owner = last;
    let i = 0;
    if (!/^\s/.test(l)) {
      owner = abs(words[0] ?? "@");
      i = 1;
    }
    let recTtl: number | null = null;
    for (; i < words.length; i++) {
      const w = words[i];
      if (w.toUpperCase() === 'IN') continue;
      const s = /^\d/.test(w) ? seconds(w) : null;
      if (s !== null && recTtl === null) {
        recTtl = s;
        continue;
      }
      break;
    }
    const type = (words[i] ?? '').toUpperCase();
    const data = words.slice(i + 1);
    last = owner;
    if (!TYPES.has(type)) {
      errors.push(`${file}:${line}: unknown RR type '${words[i] ?? ''}'`);
      continue;
    }
    const push = (value: string) => records.push({ name: owner, type: type as RecordType, value, ttl: recTtl ?? ttl ?? 86400, line });
    switch (type) {
      case 'SOA': {
        soaCount++;
        if (data.length < 7 || !/^\d+$/.test(data[2])) {
          errors.push(`${file}:${line}: unexpected end of input`);
          break;
        }
        serial = Number(data[2]);
        if (ttl === null) ttl = seconds(data[6]) ?? 86400;
        break;
      }
      case 'A':
        if (!/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.test(data[0] ?? '') || (data[0] ?? '').split('.').some((o) => Number(o) > 255)) errors.push(`${file}:${line}: bad dotted quad`);
        else push(data[0]);
        break;
      case 'AAAA':
        if (!/^[0-9a-f:]+$/i.test(data[0] ?? '')) errors.push(`${file}:${line}: bad name (check for unbalanced quotes)`);
        else push(data[0]);
        break;
      case 'CNAME':
      case 'NS':
      case 'PTR':
        if (!data[0]) errors.push(`${file}:${line}: unexpected end of input`);
        else push(abs(data[0]));
        break;
      case 'MX':
        if (!/^\d+$/.test(data[0] ?? '') || !data[1]) errors.push(`${file}:${line}: unexpected end of input`);
        else push(`${data[0]} ${abs(data[1])}`);
        break;
      case 'TXT':
        push(data.join(' ').replace(/^"(.*)"$/, '$1'));
        break;
      default:
        push(data.join(' '));
    }
  }
  const zname = zone.toLowerCase();
  if (!errors.length) {
    if (soaCount === 0) errors.push(`zone ${zname}/IN: has 0 SOA records`);
    const ns = records.filter((r) => r.type === 'NS' && r.name === zname);
    if (!ns.length && soaCount) errors.push(`zone ${zname}/IN: has no NS records`);
    for (const r of ns) {
      const inZone = r.value === zname || r.value.endsWith(`.${zname}`);
      if (inZone && !records.some((x) => x.name === r.value && (x.type === 'A' || x.type === 'AAAA'))) errors.push(`zone ${zname}/IN: NS '${r.value}' has no address records (A or AAAA)`);
    }
    for (const c of records.filter((r) => r.type === 'CNAME')) {
      if (records.some((x) => x.name === c.name && x !== c)) errors.push(`zone ${zname}/IN: ${c.name}: CNAME and other data`);
    }
    for (const r of records) {
      if (r.name !== zname && !r.name.endsWith(`.${zname}`)) errors.push(`${file}:${r.line}: ignoring out-of-zone data (${r.name})`);
    }
  }
  if (errors.length) return { errors };
  return { zone: { name: zname, serial: serial ?? 0, records: records.map(({ line: _line, ...r }) => r) }, errors };
}
