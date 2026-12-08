import { resolve } from 'node:path';
import { createServer } from 'vite';

const args = process.argv.slice(2);
const wantJson = args.includes('--json');
const casesFlagIdx = args.indexOf('--cases');
const customCasesPath = casesFlagIdx !== -1 ? args[casesFlagIdx + 1] : undefined;

const root = process.cwd();
const vite = await createServer({
  root,
  logLevel: 'silent',
  server: { middlewareMode: true },
  appType: 'custom',
  resolve: {
    alias: {
      '@': resolve(root, 'src'),
    },
  },
});

try {
  const mod = await vite.ssrLoadModule('/evals/mitra-eval/runner.ts');
  const cases = customCasesPath ? mod.loadDefaultEvalCases(customCasesPath) : mod.loadDefaultEvalCases();
  const report = mod.runDeterministicEval(cases);

  if (wantJson) {
    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  } else {
    process.stdout.write(`${mod.formatEvalReportMarkdown(report)}\n`);
  }

  if (report.failedCount > 0 || !report.guardrailInvariantsPassed) {
    process.exitCode = 1;
  }
} finally {
  await vite.close();
}
