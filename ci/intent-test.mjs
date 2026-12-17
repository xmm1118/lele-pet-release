// 聊天意图识别回归（待办/打卡/记账）：esbuild 打包 tests/intent.test.ts 后用 node 跑
import { build } from 'esbuild';
import { pathToFileURL } from 'node:url';
const out = 'node_modules/.cache/intent-test.mjs';
await build({ entryPoints: ['tests/intent.test.ts'], bundle: true, platform: 'node', format: 'esm', outfile: out, logLevel: 'error' });
await import(pathToFileURL(out).href);
