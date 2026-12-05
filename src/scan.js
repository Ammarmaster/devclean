import { readdir, lstat } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { matchRule } from './rules.js';

// Never descend into these, wherever they are.
const ALWAYS_SKIP = new Set(['.git', '.hg', '.svn', '$RECYCLE.BIN', 'System Volume Information', '.Trash']);
// Skipped only directly inside the home folder: OS data and global tool caches, not projects.
const HOME_SKIP = new Set([
  'AppData', 'Library', '.cache', '.npm', '.pnpm-store', '.yarn', '.gradle', '.m2', '.cargo', '.rustup',
  '.pub-cache', '.nuget', '.android', '.local', 'snap',
]);
// Skipped only at the root of a drive / filesystem.
const ROOT_SKIP = new Set([
  'Windows', 'Program Files', 'Program Files (x86)', 'ProgramData', 'proc', 'sys', 'dev', 'System', 'private',
]);

function createLimiter(max) {
  let active = 0;
  const queue = [];
  const next = () => {
    if (active >= max || queue.length === 0) return;
    active++;
    const { fn, resolve, reject } = queue.shift();
    fn().then(resolve, reject).finally(() => {
      active--;
      next();
    });
  };
  return (fn) => new Promise((resolve, reject) => {
    queue.push({ fn, resolve, reject });
    next();
  });
}

/**
 * Walk `root` and report every regenerable build/dependency folder.
 *
 * @param {string} root
 * @param {object} [opts]
 * @param {string[]} [opts.only] restrict to these rule types
 * @param {(t: Target) => void} [opts.onFound] a folder was found (size still null)
 * @param {(t: Target) => void} [opts.onSized] its size and age are now known
 * @param {(dirs: number) => void} [opts.onProgress]
 * @param {number} [opts.concurrency]
 * @returns {Promise<Target[]>}
 *
 * @typedef {{ path: string, rel: string, name: string, type: string, rebuild: string,
 *   bytes: number|null, files: number, mtimeMs: number|null, status: string }} Target
 */
export async function scan(root, opts = {}) {
  const { only, onFound = () => {}, onSized = () => {}, onProgress = () => {}, concurrency = 64 } = opts;
  const absRoot = path.resolve(root);
  const home = os.homedir();
  const limit = createLimiter(concurrency);
  const targets = [];
  const seenInodes = new Set();
  const projectMtimes = new Map();
  let dirs = 0;

  const readEntries = (dir) => limit(() => readdir(dir, { withFileTypes: true })).catch(() => null);

  function shouldSkip(name, parent) {
    if (ALWAYS_SKIP.has(name)) return true;
    if (parent === home && HOME_SKIP.has(name)) return true;
    if (path.dirname(parent) === parent && ROOT_SKIP.has(name)) return true;
    return false;
  }

  async function exists(p) {
    try {
      await limit(() => lstat(p));
      return true;
    } catch {
      return false;
    }
  }

  // Bytes you actually get back by deleting `dir`. Hard-linked files (pnpm, cargo)
  // are shared with another copy, so deleting this one frees nothing for them.
  async function dirSize(dir) {
    const entries = await readEntries(dir);
    if (!entries) return { bytes: 0, files: 0 };
    let bytes = 0;
    let files = 0;
    await Promise.all(entries.map(async (e) => {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) {
        const r = await dirSize(p);
        bytes += r.bytes;
        files += r.files;
        return;
      }
      try {
        const s = await limit(() => lstat(p));
        files++;
        if (s.nlink > 1) {
          const key = `${s.dev}:${s.ino}`;
          if (seenInodes.has(key)) return;
          seenInodes.add(key);
          return;
        }
        bytes += s.size;
      } catch {
        // vanished or unreadable: ignore
      }
    }));
    return { bytes, files };
  }

  // When was the project last touched? Newest mtime among the project's own entries,
  // ignoring the artifact folders themselves (they change on every install).
  function projectMtime(dir, entries) {
    if (!projectMtimes.has(dir)) {
      projectMtimes.set(dir, (async () => {
        let newest = 0;
        const names = new Set(entries.map((x) => x.name));
        await Promise.all(entries.map(async (e) => {
          if (matchRule(e.name, names)) return;
          try {
            const s = await limit(() => lstat(path.join(dir, e.name)));
            if (s.mtimeMs > newest) newest = s.mtimeMs;
          } catch {
            // ignore
          }
        }));
        return newest || null;
      })());
    }
    return projectMtimes.get(dir);
  }

  async function addTarget(full, parent, entries, rule) {
    const target = {
      path: full,
      rel: path.relative(absRoot, full).split(path.sep).join('/'),
      name: path.basename(full),
      type: rule.type,
      rebuild: rule.rebuild,
      bytes: null,
      files: 0,
      mtimeMs: null,
      status: 'sizing',
    };
    targets.push(target);
    onFound(target);
    const [size, mtimeMs] = await Promise.all([dirSize(full), projectMtime(parent, entries)]);
    target.bytes = size.bytes;
    target.files = size.files;
    target.mtimeMs = mtimeMs;
    target.status = 'ready';
    onSized(target);
  }

  async function walk(dir) {
    const entries = await readEntries(dir);
    if (!entries) return;
    dirs++;
    onProgress(dirs);
    const names = new Set(entries.map((e) => e.name));
    const tasks = [];
    for (const e of entries) {
      if (!e.isDirectory()) continue; // symlinks/junctions are not followed
      const full = path.join(dir, e.name);
      const rule = matchRule(e.name, names, only);
      if (rule) {
        tasks.push((async () => {
          if (rule.contains && !(await exists(path.join(full, rule.contains)))) return walk(full);
          return addTarget(full, dir, entries, rule);
        })());
        continue;
      }
      if (shouldSkip(e.name, dir)) continue;
      tasks.push(walk(full));
    }
    await Promise.all(tasks);
  }

  await walk(absRoot);
  return targets;
}
