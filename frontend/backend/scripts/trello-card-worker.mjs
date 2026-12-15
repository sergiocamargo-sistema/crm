import { build } from 'esbuild';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const backend = fileURLToPath(new URL('../', import.meta.url));
const output = fileURLToPath(new URL('../lib/trello-card-worker.cjs', import.meta.url));
const args = process.argv.slice(2);
const prepareOnly = args.length === 1 && args[0] === '--prepare-only';
// Compila somente o executor administrativo necessário, sem build ou deploy da aplicação.
await build({
  absWorkingDir: backend,
  entryPoints: ['src/trello-card-worker-cli.ts'],
  outfile: output,
  platform: 'node',
  target: 'node22',
  format: 'cjs',
  bundle: true,
  packages: 'external',
  write: true,
});
await build({
  absWorkingDir: backend,
  entryPoints: ['src/media-image.ts'],
  outfile: 'lib/media-image.cjs',
  platform: 'node',
  target: 'node22',
  format: 'cjs',
  bundle: true,
  packages: 'external',
});
if (prepareOnly) {
  process.stdout.write(JSON.stringify({ worker: output, ready: true }) + '\n');
} else {
  const child = spawn(process.execPath, [output, ...args], { cwd: backend, stdio: 'inherit' });
  for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => child.kill(signal));
  child.on('error', () => {
    process.exitCode = 1;
  });
  child.on('exit', (code) => {
    process.exitCode = code ?? 1;
  });
}
