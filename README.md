# Frost Diff — a faster makefun-diff 1.0.0

[![make.fun](https://make.fun/badge/diff-speed-01-run-20261126.svg)](https://make.fun/bounty/diff-speed-01-run-20261126)
[![rank](https://make.fun/badge/diff-speed-01-run-20261126/AryFlows/diff-speed-01-run-20261126/rank.svg)](https://make.fun/bounty/diff-speed-01-run-20261126)
[![reward](https://make.fun/badge/diff-speed-01-run-20261126/AryFlows/diff-speed-01-run-20261126/reward.svg)](https://make.fun/bounty/diff-speed-01-run-20261126)

An entry for [diff-speed-01-run-20261126](https://make.fun/bounty/diff-speed-01-run-20261126):
diff two texts faster. `solve.js` returns, for every `{ old, new }`,
exactly the patch makefun-diff 1.0.0 returns — the same edit script
(Myers's greedy search, common prefix then suffix, deletion preferred
when a deletion and an insertion reach the same point) and the same
patch text — but faster: lines are interned to integer ids once per
case, the search runs on typed arrays with no allocation per step, and
the furthest-reach history is one small `Int32Array` per step, which
stays cache-hot. Nothing is cached from one case to the next.

`main.ts` is the program the harness runs: it reads every case from
`/input/cases.json`, answers each one alone with `run()`, and writes
`/output/answers.json`.

## Local check

On the practice set (4 cases, ~21k–32k lines each) the answers are
byte-for-byte identical to makefun-diff 1.0.0 on every case. The diff
itself runs about 3.4x faster than the house baseline on the same
machine (median ~350 ms vs ~1,180 ms for the set, diff only); end to
end, including Node startup and the JSON input/output, the driver runs
about 2.3x faster (~690 ms vs ~1,625 ms).

## License

MIT — see [LICENSE](LICENSE).
