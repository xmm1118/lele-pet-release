// 记账回归：esbuild 打包 tests/expense-parse.test.ts（解析）和 tests/expense-fields.test.ts（写飞书前按真实列裁剪）后用 node 跑
import { build } from 'esbuild';
import { pathToFileURL } from 'node:url';
for (const name of ['expense-parse', 'expense-fields']) {
  const out = `node_modules/.cache/${name}-test.mjs`;
  await build({ entryPoints: [`tests/${name}.test.ts`], bundle: true, platform: 'node', format: 'esm', outfile: out, logLevel: 'error' });
  await import(pathToFileURL(out).href);
}
