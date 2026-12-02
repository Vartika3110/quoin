/**
 * Counts the launch-readiness checklist, so the summary table is not a
 * number somebody remembered.
 *
 *   npm run docs:readiness
 *
 * The table at the top of `docs/QUOIN_LAUNCH_READINESS.md` had drifted
 * from the rows beneath it — at `480ce0f` it claimed 85 Pass, 19 Partial
 * and 8 Blocked against an actual 83, 20 and 9. Nothing dramatic, and
 * exactly the kind of error a hand count makes: the total was right, so
 * nothing looked wrong.
 *
 * Prints the counts and exits 1 if the file's own summary table
 * disagrees, so the next person to add a row is told rather than
 * trusted.
 *
 * The rule is deliberately dumb: a row is `| ID | task | P? | status |`,
 * and its bucket is the first keyword that appears in the status cell,
 * checked in the order below. "**Pass**, with one copy note" is a pass;
 * "**Partial** (improved 25 Nov)" is a partial. Anything the rule cannot
 * place is printed rather than silently dropped, because a row nobody
 * can classify is a row nobody can act on.
 */
import { readFileSync } from "node:fs";
import path from "node:path";

const FILE = path.join(process.cwd(), "docs", "QUOIN_LAUNCH_READINESS.md");

/** `| CX-21 | … | P2 | **Pass** (fixed 27 Nov) | …`. Two- to four-letter ids. */
const ROW = /^\|\s*\*{0,2}([A-Z]{2,4}-\d{2})\*{0,2}\s*\|([^|]*)\|\s*P\d\s*\|([^|]*)\|/gm;

/** Checked in order; the first match wins. */
const BUCKETS: [label: string, test: (s: string) => boolean][] = [
  ["N/A, resolved or risk accepted", (s) => s.includes("n/a") || s.includes("risk accepted")],
  ["Blocked (no access)", (s) => s.includes("blocked")],
  ["Fail", (s) => s.includes("fail")],
  ["Partial", (s) => s.includes("partial")],
  ["Not Started", (s) => s.includes("not started")],
  ["Pass", (s) => s.includes("pass")],
  ["N/A, resolved or risk accepted", (s) => s.includes("resolved")],
];

const ORDER = [
  "Pass",
  "Partial",
  "Fail",
  "Blocked (no access)",
  "Not Started",
  "N/A, resolved or risk accepted",
];

function main(): void {
  const source = readFileSync(FILE, "utf8");

  const counts = new Map<string, number>(ORDER.map((label) => [label, 0]));
  const seen = new Map<string, number>();
  const unclassified: string[] = [];

  for (const match of source.matchAll(ROW)) {
    const [, id, , status] = match;
    seen.set(id, (seen.get(id) ?? 0) + 1);

    const lower = status.toLowerCase();
    const bucket = BUCKETS.find(([, test]) => test(lower))?.[0];
    if (!bucket) unclassified.push(`${id}: ${status.trim()}`);
    else counts.set(bucket, (counts.get(bucket) ?? 0) + 1);
  }

  const total = [...counts.values()].reduce((a, b) => a + b, 0);

  for (const label of ORDER) console.log(`${label.padEnd(32)} ${counts.get(label)}`);
  console.log(`${"Total items".padEnd(32)} ${total}`);

  const repeated = [...seen].filter(([, n]) => n > 1).map(([id]) => id);
  for (const id of repeated) console.error(`WARNING: ${id} appears ${seen.get(id)} times`);
  for (const row of unclassified) console.error(`WARNING: unclassified — ${row}`);

  /* The summary table's own figures, read back out of the same file. */
  const wrong: string[] = [];
  for (const label of [...ORDER, "**Total items**"]) {
    const want = label === "**Total items**" ? total : counts.get(label)!;
    const cell = new RegExp(
      `^\\| ${label.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")} \\| \\*{0,2}(\\d+)\\*{0,2} \\|`,
      "m",
    ).exec(source);
    if (!cell) wrong.push(`${label}: no row in the summary table`);
    else if (Number(cell[1]) !== want) wrong.push(`${label}: table says ${cell[1]}, rows say ${want}`);
  }

  if (wrong.length > 0 || repeated.length > 0 || unclassified.length > 0) {
    console.error(`\nThe summary table disagrees with the rows:\n  ${wrong.join("\n  ")}`);
    process.exit(1);
  }
  console.log("\nThe summary table agrees with the rows.");
}

main();
