// 聊天模式（桌宠小问题卡）话题/时段/闸门/回复模板回归：esbuild 打包 tests/chatq.test.ts 后用 node 跑
import { build } from 'esbuild';
import { pathToFileURL } from 'node:url';
const out = 'node_modules/.cache/chatq-test.mjs';
await build({ entryPoints: ['tests/chatq.test.ts'], bundle: true, platform: 'node', format: 'esm', outfile: out, logLevel: 'error' });
await import(pathToFileURL(out).href);
