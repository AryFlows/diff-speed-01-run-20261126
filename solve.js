// solve.js — a faster drop-in for makefun-diff 1.0.0.
//
// run(input) returns exactly the patch makefun-diff 1.0.0 returns for
// { old, new }: the same edit script and the same patch text. The rule it
// follows, in full: lines are cut after every "\n" (a "\r" is part of its
// line, a last line with no "\n" is a line too); the common prefix of lines
// is kept, then the common suffix of what is left; between them Myers's
// greedy search from the first lines, keeping on each diagonal the path
// reaching furthest into the old text, and when a deletion and an insertion
// reach the same point the deletion's (jsdiff takes the insertion's),
// never moving past either text's end, pruning no edge diagonal, and
// following every run of lines equal in both as far as it goes; the first
// path to reach both ends is the script. The patch is a header line
// "makefun-diff/1 old=N new=M hunks=H deleted=D inserted=I", then per
// hunk "@ os ol ns nl" and one line per line it covers ("=" kept, "-"
// deleted, "+" inserted); each run of changes lists its deletions before
// its insertions and shows up to 3 kept lines before and after it, and two
// runs at most 6 kept lines apart share a hunk. A line that ends its text
// with no newline is written with one and followed by a "%" line.
// Identical texts are the header line alone.
//
// It is faster than the reference because lines are interned to integer
// ids once per case, the search runs on typed arrays with no allocation
// per step (the reference builds one path object per step), and the V
// history it keeps for the backtrack is one small int32 array per step,
// which stays cache-hot where one flat history does not. Nothing is
// cached from one case to the next: every run() call builds its own
// tables, as the competition requires.

/** The patch's first word. */
const FORMAT = 'makefun-diff/1';

/** The kept lines a hunk shows before and after each change run. */
const CONTEXT = 3;

const KEEP = 0;
const DELETE = 1;
const INSERT = 2;

/**
 * Split a text into lines the way the reference does (a "\n" stays on its
 * line; a last line with no "\n" is a line too; the empty text has none),
 * keeping the line strings for the patch and interning each distinct line
 * to an integer id for the search. The intern table is shared by both
 * texts of one case, so the same line gets the same id in each. The ids
 * go straight into a growing Int32Array, so there is no second pass over
 * them. Returns { lines, ids }.
 */
function tokenize(text, intern) {
  const lines = [];
  let cap = 32768;
  let ids = new Int32Array(cap);
  let count = 0;
  const parts = text.split('\n');
  const last = parts.length - 1;
  for (let i = 0; i < last; i++) {
    const line = parts[i] + '\n';
    lines.push(line);
    let id = intern.get(line);
    if (id === undefined) {
      id = intern.size;
      intern.set(line, id);
    }
    if (count === cap) {
      cap *= 2;
      const grown = new Int32Array(cap);
      grown.set(ids);
      ids = grown;
    }
    ids[count++] = id;
  }
  if (parts[last] !== '') {
    const line = parts[last];
    lines.push(line);
    let id = intern.get(line);
    if (id === undefined) {
      id = intern.size;
      intern.set(line, id);
    }
    if (count === cap) {
      cap *= 2;
      const grown = new Int32Array(cap);
      grown.set(ids);
      ids = grown;
    }
    ids[count++] = id;
  }
  return { lines, ids: ids.subarray(0, count) };
}

/**
 * The edit script of the middle slices a[0..n) into b[0..m), as a list of
 * runs [kind, count] in order, kind one of KEEP/DELETE/INSERT. This is
 * Myers's greedy search exactly as the reference runs it — same diagonals,
 * same deletion-preferred tie-break, same snakes — but on integer ids in
 * typed arrays, with the furthest reach of every (d, k) kept for the
 * backtrack as one small Int32Array per d: row d holds the furthest reach
 * of each diagonal k in [-d, d] at index k + d + 2, with two padding slots
 * on each side that always read -1 ("no path"), so the predecessor lookups
 * never need a bounds check. A slot holds the count of old lines the
 * furthest path on that diagonal consumed (after its snake), or -1. Small
 * per-row arrays stay cache-hot where one flat history does not.
 */
function myersRuns(a, b, n, m) {
  if (n === 0 && m === 0) return [];
  const rows = [];
  // d = 0: the snake from the start on diagonal 0.
  let x = 0;
  let y = 0;
  while (x < n && y < m && a[x] === b[y]) {
    x++;
    y++;
  }
  const first = new Int32Array(5).fill(-1);
  first[2] = x;
  rows.push(first);
  let D = x === n && y === m ? 0 : -1;

  for (let d = 1; D < 0 && d <= n + m; d++) {
    const prev = rows[d - 1];
    const cur = new Int32Array(2 * d + 5).fill(-1);
    rows.push(cur);
    // Running slot index: the predecessor on k-1 is prev[ri], on k+1 is
    // prev[ri + 2], and this k is written to cur[ri + 2]. Two diagonals
    // are handled per pass; they only read the previous row, so they are
    // independent and the unroll changes nothing about the search.
    let ri = 0;
    let k = -d;
    while (k <= d && D < 0) {
      // A deletion is possible when the k-1 path still has an old line
      // to delete; an insertion when the k+1 path still has a new line.
      let rmX = prev[ri];
      let adX = prev[ri + 2];
      let byDel = rmX >= 0 && rmX < n ? rmX + 1 : -1;
      let byIns = adX >= 0 && adX - (k + 1) < m ? adX : -1;
      // Furthest into the old text wins; the deletion wins a tie.
      x = byDel >= byIns ? byDel : byIns;
      if (x >= 0) {
        y = x - k;
        while (x < n && y < m && a[x] === b[y]) {
          x++;
          y++;
        }
        cur[ri + 2] = x;
        if (x === n && y === m) {
          D = d;
          break;
        }
      }
      ri += 2;
      k += 2;
      if (k > d || D >= 0) break;
      rmX = prev[ri];
      adX = prev[ri + 2];
      byDel = rmX >= 0 && rmX < n ? rmX + 1 : -1;
      byIns = adX >= 0 && adX - (k + 1) < m ? adX : -1;
      x = byDel >= byIns ? byDel : byIns;
      if (x >= 0) {
        y = x - k;
        while (x < n && y < m && a[x] === b[y]) {
          x++;
          y++;
        }
        cur[ri + 2] = x;
        if (x === n && y === m) {
          D = d;
          break;
        }
      }
      ri += 2;
      k += 2;
    }
  }
  if (D < 0) throw new Error('diff: the search ended without reaching both ends');

  // Backtrack from (D, N-M): retrace the choices the forward pass made,
  // collecting the snake and the single edit of each step in reverse.
  const ops = [];
  let k = n - m;
  for (let d = D; d >= 1; d--) {
    const row = rows[d];
    const prow = rows[d - 1];
    x = row[k + d + 2];
    const rmX = prow[k + d];
    const adX = prow[k + d + 2];
    const canRemove = rmX >= 0 && rmX < n;
    const canAdd = adX >= 0 && adX - (k + 1) < m;
    const byDel = canRemove ? rmX + 1 : -1;
    const byIns = canAdd ? adX : -1;
    let mid;
    let kind;
    if (byDel >= byIns) {
      kind = DELETE;
      mid = byDel;
      k = k - 1;
    } else {
      kind = INSERT;
      mid = byIns;
      k = k + 1;
    }
    const snake = x - mid;
    if (snake > 0) ops.push([KEEP, snake]);
    ops.push([kind, 1]);
  }
  const firstX = rows[0][2];
  if (firstX > 0) ops.push([KEEP, firstX]);

  // Reverse into forward order, merging runs of one kind.
  const runs = [];
  for (let i = ops.length - 1; i >= 0; i--) {
    const [kind, count] = ops[i];
    const last = runs[runs.length - 1];
    if (last !== undefined && last[0] === kind) last[1] += count;
    else runs.push([kind, count]);
  }
  return runs;
}

/** A line as the patch writes it: its op, the line, a newline, and "%" on a line of its own when it had none. */
function written(op, line) {
  return line.endsWith('\n') ? op + line : op + line + '\n%\n';
}

/** makefun-diff 1.0.0's answer for one case's input. */
export function run(input) {
  if (input === null || typeof input !== 'object' || typeof input.old !== 'string' || typeof input.new !== 'string') {
    throw new TypeError('diff: the input is { old, new }, two strings');
  }
  const intern = new Map();
  const ta = tokenize(input.old, intern);
  const tb = tokenize(input.new, intern);
  const aLines = ta.lines;
  const bLines = tb.lines;
  const a = ta.ids;
  const b = tb.ids;
  const n = a.length;
  const m = b.length;

  // The common prefix, then the common suffix of what is left.
  let prefix = 0;
  while (prefix < n && prefix < m && a[prefix] === b[prefix]) prefix++;
  let suffix = 0;
  while (suffix < n - prefix && suffix < m - prefix && a[n - 1 - suffix] === b[m - 1 - suffix]) suffix++;

  const runs = [];
  if (prefix > 0) runs.push([KEEP, prefix]);
  const mid = myersRuns(a.subarray(prefix, n - suffix), b.subarray(prefix, m - suffix), n - prefix - suffix, m - prefix - suffix);
  for (const r of mid) runs.push(r);
  if (suffix > 0) runs.push([KEEP, suffix]);

  // The change runs: each a stretch of deletions and insertions between
  // two kept lines, at old line o and new line p.
  const changes = [];
  let o = 0;
  let p = 0;
  let deleted = 0;
  let inserted = 0;
  for (const r of runs) {
    const kind = r[0];
    const count = r[1];
    if (kind === KEEP) {
      o += count;
      p += count;
      continue;
    }
    let c = changes[changes.length - 1];
    if (c === undefined || c.o + c.dels !== o || c.p + c.ins !== p) {
      c = { o, p, dels: 0, ins: 0 };
      changes.push(c);
    }
    if (kind === DELETE) {
      c.dels += count;
      o += count;
      deleted += count;
    } else {
      c.ins += count;
      p += count;
      inserted += count;
    }
  }

  // The hunks: change runs at most 2 * CONTEXT kept lines apart share one.
  const hunks = [];
  for (const c of changes) {
    const h = hunks[hunks.length - 1];
    const prev = h === undefined ? undefined : h[h.length - 1];
    if (prev !== undefined && c.o - (prev.o + prev.dels) <= 2 * CONTEXT) h.push(c);
    else hunks.push([c]);
  }

  const out = [`${FORMAT} old=${n} new=${m} hunks=${hunks.length} deleted=${deleted} inserted=${inserted}\n`];
  for (const h of hunks) {
    const first = h[0];
    const last = h[h.length - 1];
    const oldStart = Math.max(0, first.o - CONTEXT);
    const newStart = first.p - (first.o - oldStart);
    const after = Math.min(CONTEXT, n - (last.o + last.dels));
    const oldEnd = last.o + last.dels + after;
    const newEnd = last.p + last.ins + after;
    out.push(`@ ${oldStart + 1} ${oldEnd - oldStart} ${newStart + 1} ${newEnd - newStart}\n`);
    let at = oldStart;
    for (const c of h) {
      for (; at < c.o; at++) out.push(written('=', aLines[at]));
      for (let i = 0; i < c.dels; i++) out.push(written('-', aLines[c.o + i]));
      for (let i = 0; i < c.ins; i++) out.push(written('+', bLines[c.p + i]));
      at = c.o + c.dels;
    }
    for (; at < oldEnd; at++) out.push(written('=', aLines[at]));
  }
  return out.join('');
}
