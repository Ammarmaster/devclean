const UNITS = ['B', 'KB', 'MB', 'GB', 'TB'];

/** 1536 -> "1.5 KB", 850000000 -> "811 MB" */
export function formatBytes(bytes) {
  if (bytes == null) return '…';
  let n = bytes;
  let i = 0;
  while (n >= 1024 && i < UNITS.length - 1) {
    n /= 1024;
    i++;
  }
  const digits = i === 0 || n >= 100 ? 0 : 1;
  return `${n.toFixed(digits)} ${UNITS[i]}`;
}

/** "100mb" -> 104857600. Plain numbers are bytes. */
export function parseSize(input) {
  const m = String(input).trim().toLowerCase().match(/^(\d+(?:\.\d+)?)\s*(b|k|kb|m|mb|g|gb|t|tb)?$/);
  if (!m) throw new Error(`Invalid size "${input}". Try 500mb or 1gb.`);
  const unit = (m[2] || 'b')[0];
  const power = { b: 0, k: 1, m: 2, g: 3, t: 4 }[unit];
  return Math.round(parseFloat(m[1]) * 1024 ** power);
}

/** "30d" | "30" -> 30, "2w" -> 14, "6m" -> 180, "1y" -> 365 (days) */
export function parseAge(input) {
  const m = String(input).trim().toLowerCase().match(/^(\d+)\s*(d|w|m|mo|y)?$/);
  if (!m) throw new Error(`Invalid age "${input}". Try 30d, 8w, 6m or 1y.`);
  const mult = { d: 1, w: 7, m: 30, mo: 30, y: 365 }[m[2] || 'd'];
  return parseInt(m[1], 10) * mult;
}

const DAY = 86_400_000;

export function ageInDays(mtimeMs, now = Date.now()) {
  if (mtimeMs == null) return null;
  return Math.max(0, Math.floor((now - mtimeMs) / DAY));
}

/** days -> "today", "3d", "5w", "8mo", "2y" */
export function formatAge(days) {
  if (days == null) return '…';
  if (days < 1) return 'today';
  if (days < 14) return `${days}d`;
  if (days < 60) return `${Math.floor(days / 7)}w`;
  if (days < 365) return `${Math.floor(days / 30)}mo`;
  return `${Math.floor(days / 365)}y`;
}
