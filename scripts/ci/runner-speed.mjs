#!/usr/bin/env node
/**
 * Runner speed probe: how fast is this CI machine, right now?
 *
 * Runs one fixed piece of work (hashing and sorting the same data every time) and takes the
 * fastest of three tries, so a noisy neighbour counts once and not three times. Prints one
 * line, `RUNNER_SPEED ms=<n> label=<name>`, writes it to the job summary, and raises a
 * `::notice::` so it shows on the run page. It never fails a job: a slow machine is a signal
 * to read next to a red test, not a reason for red.
 *
 * Why it exists: main run 48047344276 failed one hook at 60 s because its runner was about
 * 35% slow. Without this number a slow machine looks like a broken test.
 */
import { createHash } from 'node:crypto';
import { appendFileSync } from 'node:fs';

export function workload() {
  const h = createHash('sha256');
  const rows = [];
  for (let i = 0; i < 200_000; i++) {
    rows.push((i * 2654435761) % 4294967296);
    if (i % 1000 === 0) h.update(String(rows[i]));
  }
  rows.sort((a, b) => a - b);
  return h.digest('hex') + rows[rows.length >> 1];
}

export function measure(tries = 3, now = () => performance.now(), work = workload) {
  let best = Infinity;
  for (let i = 0; i < tries; i++) {
    const t0 = now();
    work();
    const ms = now() - t0;
    if (ms < best) best = ms;
  }
  return Math.round(best);
}

export function line(ms, label) {
  return `RUNNER_SPEED ms=${ms} label=${label}`;
}

function main() {
  const label = process.argv[2] || process.env.RUNNER_SPEED_LABEL || 'unlabelled';
  const out = line(measure(), label);
  console.log(out);
  console.log(`::notice title=Runner speed (${label})::${out}`);
  if (process.env.GITHUB_STEP_SUMMARY) {
    try {
      appendFileSync(
        process.env.GITHUB_STEP_SUMMARY,
        `**Runner speed** (${label}): ${out.split(' ')[1].slice(3)} ms for a fixed workload; lower is faster.\n`
      );
    } catch {
      /* the summary is a convenience */
    }
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  try {
    main();
  } catch (e) {
    console.log(`RUNNER_SPEED unavailable: ${e instanceof Error ? e.message : e}`);
  }
}
