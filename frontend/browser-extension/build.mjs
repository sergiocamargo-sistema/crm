import { readFile, mkdir, copyFile, writeFile, rm } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
const root = path.dirname(fileURLToPath(import.meta.url));
const identity = JSON.parse(await readFile(path.join(root, 'identity.json'), 'utf8'));
const directory = path.join(root, 'dist');
await rm(directory, { force: true, recursive: true });
await mkdir(path.join(directory, 'vendor'), { recursive: true });
for (const file of ['main.js', 'content.js', 'background.js', 'popup.js', 'popup.html'])
  await copyFile(path.join(root, file), path.join(directory, file));
const dependency = path.join(root, 'node_modules/@wppconnect/wa-js');
await copyFile(
  path.join(dependency, 'dist/wppconnect-wa.js'),
  path.join(directory, 'vendor/wppconnect-wa.js'),
);
await copyFile(
  path.join(dependency, 'dist/wppconnect-wa.js.LICENSE.txt'),
  path.join(directory, 'vendor/THIRD-PARTY-LICENSES.txt'),
);
await copyFile(path.join(dependency, 'LICENSE'), path.join(directory, 'vendor/WA-JS-LICENSE.txt'));
const manifest = {
  manifest_version: 3,
  minimum_chrome_version: '120',
  name: 'WhatsApp · Gabinete CRM',
  version: '1.1.0',
  key: identity.key,
  description:
    'Conecta o WhatsApp Web do computador à importação e à fila autorizada do Gabinete CRM.',
  permissions: ['storage', 'alarms'],
  host_permissions: [
    'https://web.whatsapp.com/*',
    'https://southamerica-east1-sergio-6ceff.cloudfunctions.net/*',
    'https://storage.googleapis.com/sergio-6ceff.firebasestorage.app/*',
  ],
  background: { service_worker: 'background.js' },
  action: { default_popup: 'popup.html' },
  externally_connectable: {
    matches: [
      'https://sergio-6ceff-homologacao.web.app/*',
      'https://sergio-6ceff-homologacao.firebaseapp.com/*',
    ],
  },
  content_scripts: [
    {
      matches: ['https://web.whatsapp.com/*'],
      js: ['vendor/wppconnect-wa.js', 'main.js'],
      run_at: 'document_start',
      world: 'MAIN',
    },
    { matches: ['https://web.whatsapp.com/*'], js: ['content.js'], run_at: 'document_start' },
  ],
};
await writeFile(path.join(directory, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
const downloads = path.join(root, '../public/downloads');
await mkdir(downloads, { recursive: true });
execFileSync('python3', [
  '-c',
  'import pathlib,sys,zipfile; source=pathlib.Path(sys.argv[1]); target=sys.argv[2]; z=zipfile.ZipFile(target,"w",zipfile.ZIP_DEFLATED); [z.write(f,str(f.relative_to(source))) for f in sorted(source.rglob("*")) if f.is_file()]; z.close()',
  directory,
  path.join(downloads, 'gabinete-whatsapp-extensao.zip'),
]);
console.log(`Extensão ${identity.id} empacotada para publicação.`);
