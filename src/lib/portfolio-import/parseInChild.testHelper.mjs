// Runs the XLSX parser on stdin in its own process, so a test of a costly workbook can be killed instead of hanging
// the suite. Node strips the types itself; the hook only adds the `.ts` that relative imports leave out.

import { registerHooks } from 'node:module';
import { buffer } from 'node:stream/consumers';

registerHooks({
  resolve(specifier, context, nextResolve) {
    const ours = !context.parentURL?.includes('node_modules');
    const bare = ours && specifier.startsWith('.') && !/\.[cm]?[jt]s$/.test(specifier);
    return nextResolve(bare ? `${specifier}.ts` : specifier, context);
  },
});

const { parseXlsxBuffer } = await import('./extractStructured.ts');
const outcome = await parseXlsxBuffer(await buffer(process.stdin), { deadlineMs: Number(process.argv[2]) });
process.stdout.write(JSON.stringify(outcome));
