// Measures how well the local model follows the rules on files with known answers.
//
// Usage:
//   npm run bench -- [--rule=R1,R3] [--out=bench-results/name]
//
// Every case in bench-cases.json names a file at a git ref and the violations it really has.
// Each rule is asked separately, so the report shows time and accuracy per rule.
// A finding counts as correct when the rule matches and the line is inside the expected
// range (± tolerance); every other accepted finding is a false positive.

import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { createOllamaClient, REPO_ROOT, ruleFilter, flagValue, selectRules } from './config.ts';
import { reviewSource } from './review.ts';
import { appliesTo } from './rules.ts';
import type { Issue, RejectedIssue, UsageStats } from './types.ts';

interface Expectation {
  rule: string;
  line: number;
  to?: number;
}

interface BenchCase {
  ref: string;
  path: string;
  note?: string;
  expect: Expectation[];
}

type Verdict = 'correct' | 'duplicate' | 'false positive';

interface RuleRun {
  file: string;
  rule: string;
  seconds: number;
  findings: { issue: Issue; verdict: Verdict }[];
  missed: Expectation[];
  rejected: RejectedIssue[];
  warnings: string[];
  error?: string;
}

const CASES_PATH = resolve(REPO_ROOT, 'tools/llm-review/bench-cases.json');

function gitShow(ref: string, path: string): string {
  return execFileSync('git', ['show', `${ref}:${path}`], { cwd: REPO_ROOT, encoding: 'utf8' });
}

/** Matches accepted findings to expectations of the same rule. */
function score(
  issues: readonly Issue[],
  expected: readonly Expectation[],
  tolerance: number,
): { findings: RuleRun['findings']; missed: Expectation[] } {
  const hit = new Set<Expectation>();
  const findings = issues.map((issue) => {
    const match = expected.find(
      (e) => issue.line >= e.line - tolerance && issue.line <= (e.to ?? e.line) + tolerance,
    );
    if (!match) {
      return { issue, verdict: 'false positive' as const };
    }
    if (hit.has(match)) {
      return { issue, verdict: 'duplicate' as const };
    }
    hit.add(match);
    return { issue, verdict: 'correct' as const };
  });
  return { findings, missed: expected.filter((e) => !hit.has(e)) };
}

function pct(part: number, whole: number): string {
  return whole === 0 ? '–' : `${Math.round((part / whole) * 100)}%`;
}

function summarize(runs: readonly RuleRun[], ruleIds: readonly string[], model: string, totalSeconds: number, stats: UsageStats): string {
  const out: string[] = [];
  const count = (list: readonly RuleRun[], verdict: Verdict): number =>
    list.reduce((n, r) => n + r.findings.filter((f) => f.verdict === verdict).length, 0);

  out.push(`# Benchmark: ${model}`, '');
  out.push(
    `${new Set(runs.map((r) => r.file)).size} files · ${runs.length} requests · ` +
      `${(totalSeconds / 60).toFixed(1)} min · ${stats.tokensIn} tokens in / ${stats.tokensOut} out`,
    '',
  );
  out.push('| Rule | Found | Missed | False positives | Caught by guards | Avg s/request |');
  out.push('| --- | --- | --- | --- | --- | --- |');
  for (const id of [...ruleIds, 'Total']) {
    const list = id === 'Total' ? runs : runs.filter((r) => r.rule === id);
    if (list.length === 0) {
      continue;
    }
    const found = count(list, 'correct');
    const missed = list.reduce((n, r) => n + r.missed.length, 0);
    const fp = count(list, 'false positive');
    const guarded = list.reduce((n, r) => n + r.rejected.length, 0);
    const avg = list.reduce((n, r) => n + r.seconds, 0) / list.length;
    out.push(`| ${id} | ${found}/${found + missed} | ${missed} | ${fp} | ${guarded} | ${avg.toFixed(1)} |`);
  }

  const reasons = new Map<string, number>();
  for (const { reason } of runs.flatMap((r) => r.rejected)) {
    const key = reason.replace(/near line \d+/, 'near the line').replace(/anchor .*/, 'anchor').replace(/line \d+ does/, 'line does');
    reasons.set(key, (reasons.get(key) ?? 0) + 1);
  }
  if (reasons.size > 0) {
    out.push('', '## Why the guards rejected findings', '');
    for (const [reason, n] of [...reasons].sort((a, b) => b[1] - a[1])) {
      out.push(`- ${n} × ${reason}`);
    }
  }

  out.push('', '## Findings', '');
  for (const file of new Set(runs.map((r) => r.file))) {
    out.push(`### ${file}`, '');
    const fileRuns = runs.filter((r) => r.file === file);
    for (const run of fileRuns) {
      for (const { issue, verdict } of run.findings) {
        const mark = verdict === 'correct' ? '✅' : verdict === 'duplicate' ? '➖' : '❌';
        out.push(`- ${mark} L${issue.line} ${issue.rule} \`${issue.evidence.trim()}\` — ${issue.message}`);
      }
      for (const miss of run.missed) {
        out.push(`- ⚠️ missed ${miss.rule} at L${miss.line}${miss.to ? `-${miss.to}` : ''}`);
      }
      for (const warning of run.warnings) {
        out.push(`- ⚠️ ${run.rule}: ${warning}`);
      }
      if (run.error) {
        out.push(`- 💥 ${run.rule}: ${run.error}`);
      }
    }
    if (fileRuns.every((r) => r.findings.length === 0 && r.missed.length === 0 && !r.error && r.warnings.length === 0)) {
      out.push('- ✓ nothing reported, nothing expected');
    }
    out.push('');
  }
  return out.join('\n');
}

async function main(): Promise<void> {
  const argv = process.argv.slice(2);
  const config = JSON.parse(readFileSync(CASES_PATH, 'utf8')) as { tolerance: number; cases: BenchCase[] };
  const rules = selectRules(ruleFilter(argv));
  const client = createOllamaClient();
  const outBase = resolve(REPO_ROOT, flagValue(argv, 'out') ?? `bench-results/${client.config.model.replace(/[^\w.-]+/g, '_')}`);
  const stats: UsageStats = { tokensIn: 0, tokensOut: 0 };
  const runs: RuleRun[] = [];
  const started = Date.now();

  const contextCache = new Map<string, string>();
  console.log(`model=${client.config.model}  rules=${rules.map((r) => r.id).join(',')}  cases=${config.cases.length}\n`);

  for (const benchCase of config.cases) {
    const source = gitShow(benchCase.ref, benchCase.path);
    const loadContext = async (path: string): Promise<string> => {
      const key = `${benchCase.ref}:${path}`;
      if (!contextCache.has(key)) {
        contextCache.set(key, gitShow(benchCase.ref, path));
      }
      return contextCache.get(key)!;
    };
    for (const rule of rules.filter((r) => appliesTo(r, benchCase.path))) {
      const expected = benchCase.expect.filter((e) => e.rule === rule.id);
      const t0 = Date.now();
      let run: RuleRun;
      try {
        const review = await reviewSource(source, benchCase.path, [rule], client, { allInOne: false, loadContext }, stats);
        run = {
          file: benchCase.path,
          rule: rule.id,
          seconds: (Date.now() - t0) / 1000,
          ...score(review.accepted, expected, config.tolerance),
          rejected: review.rejected,
          warnings: review.warnings,
        };
      } catch (error) {
        run = {
          file: benchCase.path,
          rule: rule.id,
          seconds: (Date.now() - t0) / 1000,
          findings: [],
          missed: expected,
          rejected: [],
          warnings: [],
          error: error instanceof Error ? error.message : String(error),
        };
      }
      runs.push(run);
      const verdicts = run.findings.map((f) => (f.verdict === 'correct' ? '✅' : f.verdict === 'duplicate' ? '➖' : '❌')).join('');
      console.log(
        `${benchCase.path} ${rule.id}  ${run.seconds.toFixed(1)}s  ${verdicts || '·'}` +
          `${run.missed.length ? `  missed ${run.missed.length}` : ''}${run.rejected.length ? `  guarded ${run.rejected.length}` : ''}` +
          `${run.error ? `  ERROR ${run.error}` : ''}`,
      );
      // Saved after every request, so a crash or a stop keeps what was measured so far.
      mkdirSync(dirname(outBase), { recursive: true });
      writeFileSync(`${outBase}.json`, JSON.stringify({ model: client.config.model, runs }, null, 2));
    }
  }

  const report = summarize(runs, rules.map((r) => r.id), client.config.model, (Date.now() - started) / 1000, stats);
  writeFileSync(`${outBase}.md`, report);
  console.log(`\n${report}\n\nSaved ${outBase}.md and ${outBase}.json`);
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
