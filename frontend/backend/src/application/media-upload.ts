import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import ffmpegPath from 'ffmpeg-static';
import { MAX_ATTACHMENT_SIZE } from '../../../src/app/features/requests/models/attachment-files';
import { ApplicationError } from './error';

interface PreparedUpload {
  readonly name: string;
  readonly mimeType: string;
  readonly data: Uint8Array;
}
// Uma conversão por instância; consultas e gravações comuns não entram nesta fila.
let processing = false;
const waiters: Array<() => void> = [];
async function acquire(): Promise<() => void> {
  if (processing) {
    if (waiters.length >= 3) throw busy();
    await new Promise<void>((resolve, reject) => {
      const enter = () => {
        clearTimeout(timer);
        resolve();
      };
      const timer = setTimeout(() => {
        const index = waiters.indexOf(enter);
        if (index >= 0) waiters.splice(index, 1);
        reject(busy());
      }, 15_000);
      waiters.push(enter);
    });
  } else processing = true;
  return () => {
    const next = waiters.shift();
    if (next) next();
    else processing = false;
  };
}
const busy = () =>
  new ApplicationError(
    503,
    'MEDIA_BUSY',
    'Há outro arquivo sendo preparado. Aguarde alguns segundos e tente novamente.',
  );
const execute = (binary: string, args: readonly string[], timeout: number): Promise<void> =>
  new Promise((resolve, reject) => {
    execFile(
      binary,
      [...args],
      { timeout, killSignal: 'SIGKILL', maxBuffer: 256 * 1024, windowsHide: true },
      (error) => (error ? reject(error) : resolve()),
    );
  });

/** O original existe apenas em temporário privado; só a versão preparada vai ao Storage. */
export async function prepareMediaUpload(
  name: string,
  mimeType: string,
  data: Uint8Array,
): Promise<PreparedUpload> {
  const photo = mimeType.startsWith('image/');
  const video = mimeType.startsWith('video/');
  if (!photo && !video) return { name, mimeType, data };
  const release = await acquire();
  let directory: string | undefined;
  try {
    directory = await mkdtemp(join(tmpdir(), 'crm-media-'));
    const input = join(directory, 'input');
    const output = join(directory, photo ? 'output.webp' : 'output.mp4');
    await writeFile(input, data, { mode: 0o600 });
    if (photo) {
      await execute(
        process.execPath,
        ['--max-old-space-size=384', join(__dirname, 'media-image.cjs'), input, output, mimeType],
        30_000,
      );
    } else {
      if (!ffmpegPath) throw new Error('Video encoder unavailable');
      await execute(
        ffmpegPath,
        [
          '-hide_banner',
          '-loglevel',
          'error',
          '-nostdin',
          '-y',
          '-threads',
          '1',
          '-max_pixels',
          '16777216',
          '-protocol_whitelist',
          'file,pipe',
          '-f',
          'mov',
          '-i',
          input,
          '-map',
          '0:v:0',
          '-map',
          '0:a:0?',
          '-map_metadata',
          '-1',
          '-map_chapters',
          '-1',
          '-vf',
          "scale=w='if(gte(iw,ih),min(1280,iw),min(720,iw))':h='if(gte(iw,ih),min(720,ih),min(1280,ih))':force_original_aspect_ratio=decrease:force_divisible_by=2,setsar=1",
          '-c:v',
          'libx264',
          '-preset',
          'veryfast',
          '-crf',
          '26',
          '-maxrate',
          '1800k',
          '-bufsize',
          '3600k',
          '-threads',
          '1',
          '-pix_fmt',
          'yuv420p',
          '-fpsmax',
          '30',
          '-c:a',
          'aac',
          '-b:a',
          '96k',
          '-ac',
          '2',
          '-movflags',
          '+faststart',
          output,
        ],
        120_000,
      );
    }
    const size = (await stat(output)).size;
    if (!size || size > MAX_ATTACHMENT_SIZE)
      throw new ApplicationError(
        422,
        'MEDIA_TOO_LARGE',
        'Não foi possível preparar este arquivo dentro de 20 MB. Envie uma versão menor ou divida o vídeo.',
      );
    return {
      name: `${name.replace(/\.[^.]+$/u, '').slice(0, 245)}.${photo ? 'webp' : 'mp4'}`,
      mimeType: photo ? 'image/webp' : 'video/mp4',
      data: await readFile(output),
    };
  } catch (error: unknown) {
    if (error instanceof ApplicationError) throw error;
    throw new ApplicationError(
      422,
      'MEDIA_PROCESSING_FAILED',
      'Não foi possível reduzir este arquivo. Envie outra foto ou um vídeo menor.',
    );
  } finally {
    try {
      if (directory) await rm(directory, { recursive: true, force: true });
    } finally {
      release();
    }
  }
}
