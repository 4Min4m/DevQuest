import type { CommandContext } from '../../shell/types';
import { parseRef } from '../catalog';
import { humanDuration, humanSize, shortId, table } from '../format';
import { connect, daemonError, parseFlags, requireArgs, usage } from './common';

export function dockerImages(ctx: CommandContext, cmd = 'images'): number {
  let p;
  try {
    p = parseFlags(ctx.args, {
      flags: { '-q': { key: 'quiet' }, '--quiet': { key: 'quiet' }, '-a': { key: 'all' }, '--all': { key: 'all' }, '--no-trunc': { key: 'noTrunc' } },
    });
  } catch (e) {
    return usage(ctx, cmd, e);
  }
  const engine = connect(ctx);
  if (typeof engine === 'number') return engine;
  let list = [...engine.d.images].sort((a, b) => b.created - a.created || (a.repository < b.repository ? -1 : 1));
  if (p.args[0]) {
    const { repository, tag } = parseRef(p.args[0]);
    list = list.filter((i) => i.repository === repository && (!p.args[0].includes(':') || i.tag === tag));
  }
  const id = (h: string) => (p.opts.noTrunc ? `sha256:${h}` : shortId(h));
  if (p.opts.quiet) {
    for (const i of [...new Map(list.map((i) => [i.id, i])).values()]) ctx.out(id(i.id) + '\n');
    return 0;
  }
  const rows = [['REPOSITORY', 'TAG', 'IMAGE ID', 'CREATED', 'SIZE']];
  for (const i of list) rows.push([i.repository, i.tag, id(i.id), `${humanDuration(engine.now - i.created)} ago`, humanSize(i.size)]);
  ctx.out(table(rows));
  return 0;
}

export function dockerPull(ctx: CommandContext, cmd = 'pull'): number {
  let p;
  try {
    p = parseFlags(ctx.args, { flags: { '-q': { key: 'quiet' }, '--quiet': { key: 'quiet' } } });
    requireArgs(cmd, p.args, 1, '[OPTIONS] NAME[:TAG|@DIGEST]');
  } catch (e) {
    return usage(ctx, cmd, e);
  }
  const engine = connect(ctx);
  if (typeof engine === 'number') return engine;
  const ref = p.args[0];
  const { repository, tag } = parseRef(ref);
  if (!p.opts.quiet && !/:[^/]+$/.test(ref)) ctx.out('Using default tag: latest\n');
  try {
    const { lines } = engine.pull(ref);
    if (!p.opts.quiet) ctx.out(lines.join('\n') + '\n');
    ctx.out(`docker.io/library/${repository}:${tag}\n`);
    return 0;
  } catch (e) {
    return daemonError(ctx, e);
  }
}

export function dockerRmi(ctx: CommandContext, cmd = 'rmi'): number {
  let p;
  try {
    p = parseFlags(ctx.args, { flags: { '-f': { key: 'force' }, '--force': { key: 'force' } } });
    requireArgs(cmd, p.args, 1, '[OPTIONS] IMAGE [IMAGE...]');
  } catch (e) {
    return usage(ctx, cmd, e);
  }
  const engine = connect(ctx);
  if (typeof engine === 'number') return engine;
  let code = 0;
  for (const ref of p.args) {
    try {
      ctx.out(engine.removeImage(ref, !!p.opts.force).join('\n') + '\n');
    } catch (e) {
      code = daemonError(ctx, e) && 1;
    }
  }
  return code;
}

const ARCHIVE = 'devquest-docker-archive v1';

/** `docker save -o FILE IMAGE...` (or to a redirected stdout): images as one archive file. */
export function dockerSave(ctx: CommandContext, cmd = 'save'): number {
  let p;
  try {
    p = parseFlags(ctx.args, { flags: { '-o': { key: 'output', value: true }, '--output': { key: 'output', value: true } } });
    requireArgs(cmd, p.args, 1, '[OPTIONS] IMAGE [IMAGE...]');
  } catch (e) {
    return usage(ctx, cmd, e);
  }
  const engine = connect(ctx);
  if (typeof engine === 'number') return engine;
  const images = [];
  for (const ref of p.args) {
    const img = engine.findImage(ref);
    if (!img) {
      ctx.err(`Error response from daemon: reference does not exist\n`);
      return 1;
    }
    images.push(img);
  }
  const text = `${ARCHIVE}\n${JSON.stringify(images)}\n`;
  const out = p.opts.output as string | undefined;
  if (!out) {
    if (ctx.stdoutIsTTY) {
      ctx.err('cowardly refusing to save to a terminal. Use the -o flag or redirect\n');
      return 1;
    }
    ctx.out(text);
    return 0;
  }
  try {
    ctx.vfs.writeFile(ctx.resolve(out), text);
  } catch {
    ctx.err(`failed to save image: invalid output path: directory "${out.replace(/\/[^/]*$/, '') || '.'}" does not exist\n`);
    return 1;
  }
  return 0;
}

/** `docker load -i FILE` (or from stdin). */
export function dockerLoad(ctx: CommandContext, cmd = 'load'): number {
  let p;
  try {
    p = parseFlags(ctx.args, { flags: { '-i': { key: 'input', value: true }, '--input': { key: 'input', value: true }, '-q': { key: 'quiet' }, '--quiet': { key: 'quiet' } } });
  } catch (e) {
    return usage(ctx, cmd, e);
  }
  const engine = connect(ctx);
  if (typeof engine === 'number') return engine;
  let text = ctx.stdin;
  if (p.opts.input) {
    try {
      text = ctx.vfs.readFile(ctx.resolve(p.opts.input as string));
    } catch {
      ctx.err(`open ${p.opts.input}: no such file or directory\n`);
      return 1;
    }
  }
  if (!text.startsWith(ARCHIVE + '\n')) {
    ctx.err(text ? 'Error response from daemon: unexpected EOF\n' : 'requested load from stdin, but stdin is empty\n');
    return 1;
  }
  const images = JSON.parse(text.slice(ARCHIVE.length + 1)) as (typeof engine.d.images)[number][];
  for (const img of images) {
    const old = engine.findImage(`${img.repository}:${img.tag}`);
    if (old && old.id !== img.id) {
      engine.d.images = engine.d.images.filter((i) => i !== old);
      ctx.out(`The image ${img.repository}:${img.tag} already exists, renaming the old one with ID sha256:${old.id} to empty string\n`);
    }
    if (!engine.d.images.some((i) => i.id === img.id && i.repository === img.repository && i.tag === img.tag)) engine.d.images.push(img);
    ctx.out(`Loaded image: ${img.repository}:${img.tag}\n`);
  }
  return 0;
}
