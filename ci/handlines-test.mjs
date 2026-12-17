// 2026-12-17 手模式按角色台词回归：esbuild 打包 tests/handlines.test.ts 后用 node 跑
import { build } from 'esbuild';
import { pathToFileURL } from 'node:url';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
const out = join(tmpdir(), `handlines-test-${process.pid}.mjs`);
await build({ entryPoints: ['tests/handlines.test.ts'], bundle: true, platform: 'node', format: 'esm', outfile: out, logLevel: 'error', define: { 'import.meta.env': '{}' } });
await import(pathToFileURL(out).href);
