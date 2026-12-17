// 2026-12-15 状态数值 / 打开软件就开工 / 派活自动选目标 的纯函数回归：esbuild 打包 tests/misc.test.ts 后用 node 跑
import { build } from 'esbuild';
import { pathToFileURL } from 'node:url';
const out = 'node_modules/.cache/misc-test.mjs';
await build({ entryPoints: ['tests/misc.test.ts'], bundle: true, platform: 'node', format: 'esm', outfile: out, logLevel: 'error' });
await import(pathToFileURL(out).href);
