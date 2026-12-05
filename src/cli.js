import { readFileSync, statSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline/promises';
import { ageInDays, formatAge, formatBytes, parseAge, parseSize } from './format.js';
import { TYPES } from './rules.js';
import { scan } from './scan.js';
import { runTui } from './tui.js';
import { c, colorSize, colorType, sortTargets } from './ui.js';

const VERSION = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version;

const HELP = `
  ${c.bold('devclean')} ${c.dim(`v${VERSION}`)}  Find and delete node_modules, build caches and virtualenvs you forgot about.

  ${c.bold('Usage')}
    npx devclean [path] [options]        ${c.dim('path defaults to the current folder')}

  ${c.bold('Options')}
    -o, --older-than <age>   only projects untouched for this long  ${c.dim('30d, 8w, 6m, 1y')}
    -m, --min-size <size>    only folders at least this big          ${c.dim('100mb, 1gb')}
    -t, --only <types>       only these types, comma separated        ${c.dim(`${TYPES.join(',')}`)}
    -l, --list               print the results instead of opening the picker
        --json               print the results as JSON
        --delete             delete everything that matches, no picker
    -y, --yes                with --delete: don't ask for confirmation
        --dry-run            with --delete: show what would go, delete nothing
    -h, --help               show this help
    -v, --version            show the version

  ${c.bold('Picker keys')}
    ↑/↓ or j/k move · space select · a select all · o select stale · s sort · enter delete · q quit

  ${c.bold('Examples')}
    npx devclean ~/code
    npx devclean ~/code --older-than 3m --min-size 200mb --list
    npx devclean . --only node,rust --delete --dry-run
`;

export function parseArgs(argv) {
  const opts = { root: null, olderThan: null, minSize: 0, only: null, list: false, json: false, delete: false, yes: false, dryRun: false };
  const takeValue = (i, flag) => {
    const v = argv[i + 1];
    if (v == null || v.startsWith('-')) throw new Error(`${flag} needs a value`);
    return v;
  };
  for (let i = 0; i < argv.length; i++) {
    let arg = argv[i];
    let inline = null;
    if (arg.startsWith('--') && arg.includes('=')) [arg, inline] = [arg.slice(0, arg.indexOf('=')), arg.slice(arg.indexOf('=') + 1)];
    const value = () => (inline != null ? inline : takeValue(i++, arg));
    switch (arg) {
      case '-h': case '--help': opts.help = true; break;
      case '-v': case '--version': opts.version = true; break;
      case '-o': case '--older-than': opts.olderThan = parseAge(value()); break;
      case '-m': case '--min-size': opts.minSize = parseSize(value()); break;
      case '-t': case '--only': {
        opts.only = value().split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
        const bad = opts.only.filter((t) => !TYPES.includes(t));
        if (bad.length) throw new Error(`Unknown type "${bad.join(', ')}". Known types: ${TYPES.join(', ')}`);
        break;
      }
      case '-l': case '--list': opts.list = true; break;
      case '--json': opts.json = true; break;
      case '--delete': opts.delete = true; break;
      case '-y': case '--yes': opts.yes = true; break;
      case '--dry-run': opts.dryRun = true; break;
      default:
        if (arg.startsWith('-')) throw new Error(`Unknown option ${arg}. Run devclean --help`);
        if (opts.root) throw new Error(`Only one path please (got "${opts.root}" and "${arg}")`);
        opts.root = arg;
    }
  }
  return opts;
}

function expandHome(p) {
  return p === '~' || p.startsWith('~/') || p.startsWith('~\\') ? path.join(os.homedir(), p.slice(1)) : p;
}

function makeFilter(opts) {
  return (t) => {
    if (opts.minSize && t.bytes != null && t.bytes < opts.minSize) return false;
    if (opts.olderThan != null && t.mtimeMs != null && ageInDays(t.mtimeMs) < opts.olderThan) return false;
    return true;
  };
}

function printTable(list, root) {
  const total = list.reduce((s, t) => s + t.bytes, 0);
  if (!list.length) {
    console.log(`\n  Nothing to clean in ${root} ✨\n`);
    return;
  }
  console.log('');
  for (const t of list) {
    const size = colorSize(t.bytes, formatBytes(t.bytes).padStart(9));
    const age = c.dim(formatAge(ageInDays(t.mtimeMs)).padStart(6));
    console.log(`  ${size}  ${age}  ${colorType(t.type)}${' '.repeat(Math.max(1, 10 - t.type.length))}${t.rel}`);
  }
  console.log(`\n  ${c.bold(`${list.length} folders`)} · ${colorSize(total)} reclaimable in ${root}\n`);
}

async function confirm(question) {
  if (!process.stdin.isTTY) return false;
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  const answer = await rl.question(question);
  rl.close();
  return /^y(es)?$/i.test(answer.trim());
}

export async function main(argv = process.argv.slice(2)) {
  let opts;
  try {
    opts = parseArgs(argv);
  } catch (err) {
    console.error(c.red(`  ${err.message}`));
    return 2;
  }
  if (opts.help) {
    console.log(HELP);
    return 0;
  }
  if (opts.version) {
    console.log(VERSION);
    return 0;
  }

  const root = path.resolve(expandHome(opts.root || '.'));
  try {
    if (!statSync(root).isDirectory()) throw new Error();
  } catch {
    console.error(c.red(`  Not a folder: ${root}`));
    return 2;
  }

  const filter = makeFilter(opts);
  const interactive = !opts.list && !opts.json && !opts.delete && process.stdout.isTTY && process.stdin.isTTY;

  if (interactive) {
    const result = await runTui({
      root,
      filter,
      staleDays: opts.olderThan ?? 30,
      startScan: (handlers) => scan(root, { only: opts.only, ...handlers }),
    });
    if (result.deleted) {
      console.log(`\n  ${c.green('✨')} devclean freed ${c.green(c.bold(formatBytes(result.freed)))} across ${result.deleted} folder${result.deleted === 1 ? '' : 's'}.`);
      console.log(c.dim('     If it helped, a ⭐ on GitHub helps others find it.\n'));
    } else {
      const left = result.targets.filter(filter).reduce((s, t) => s + (t.bytes || 0), 0);
      console.log(`\n  Nothing deleted. ${formatBytes(left)} is still waiting whenever you are.\n`);
    }
    return 0;
  }

  if (!opts.json) process.stderr.write(c.dim(`  Scanning ${root} …\n`));
  const found = await scan(root, { only: opts.only });
  const list = sortTargets(found.filter(filter), 'size');

  if (opts.json) {
    const rows = list.map((t) => ({
      path: t.path,
      type: t.type,
      bytes: t.bytes,
      files: t.files,
      lastModified: t.mtimeMs ? new Date(t.mtimeMs).toISOString() : null,
      rebuild: t.rebuild,
    }));
    if (!opts.delete) {
      console.log(JSON.stringify(rows, null, 2));
      return 0;
    }
  } else {
    printTable(list, root);
  }

  if (!opts.delete || !list.length) return 0;

  const total = list.reduce((s, t) => s + t.bytes, 0);
  if (opts.dryRun) {
    console.log(`  ${c.yellow('Dry run:')} would delete ${list.length} folders and free ${formatBytes(total)}.\n`);
    return 0;
  }
  if (!opts.yes && !(await confirm(`  Delete these ${list.length} folders (${formatBytes(total)})? [y/N] `))) {
    console.log(process.stdin.isTTY ? '  Cancelled.\n' : '  Not a terminal: pass --yes to delete without asking.\n');
    return 1;
  }

  let freed = 0;
  let failed = 0;
  for (const t of list) {
    try {
      await rm(t.path, { recursive: true, force: true, maxRetries: 3 });
      freed += t.bytes;
    } catch (err) {
      failed++;
      console.error(c.red(`  Could not delete ${t.rel}: ${err.code || err.message}`));
    }
  }
  console.log(`  ${c.green('✨')} freed ${c.green(c.bold(formatBytes(freed)))}${failed ? c.red(` (${failed} failed)`) : ''}.\n`);
  return failed ? 1 : 0;
}
