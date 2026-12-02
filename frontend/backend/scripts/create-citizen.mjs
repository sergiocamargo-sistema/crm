import { build } from 'esbuild';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const backend = fileURLToPath(new URL('../', import.meta.url));
await build({
  absWorkingDir: backend,
  entryPoints: ['src/create-citizen-cli.ts'],
  outfile: 'lib/create-citizen.cjs',
  platform: 'node',
  target: 'node22',
  format: 'cjs',
  bundle: true,
  packages: 'external',
});
const child = spawn(process.execPath, ['lib/create-citizen.cjs', ...process.argv.slice(2)], {
  cwd: backend,
  stdio: 'inherit',
});
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => child.kill(signal));
child.on('error', () => {
  process.exitCode = 1;
});
child.on('exit', (code) => {
  process.exitCode = code ?? 1;
});
