import { readFile } from 'node:fs/promises';
import sharp from 'sharp';

// Executável separado para encerrar inclusive decodificadores síncronos em caso de timeout.
async function main(): Promise<void> {
  const [input, output, mimeType] = process.argv.slice(2);
  if (!input || !output || !mimeType) throw new Error('Missing media arguments');
  sharp.cache(false);
  sharp.concurrency(1);
  const limitInputPixels = 48_000_000;
  let image: sharp.Sharp;
  if (mimeType === 'image/heic' || mimeType === 'image/heif') {
    const { default: decode } = await import('heic-decode');
    const images = await decode.all({ buffer: await readFile(input) });
    try {
      const first = images[0];
      if (!first || first.width * first.height > limitInputPixels)
        throw new Error('Image too large');
      const decoded = await first.decode();
      image = sharp(Buffer.from(decoded.data), {
        raw: { width: decoded.width, height: decoded.height, channels: 4 },
        limitInputPixels,
      });
      await save(image, output);
    } finally {
      images.dispose();
    }
  } else {
    image = sharp(input, { animated: true, limitInputPixels, failOn: 'error' });
    await save(image, output);
  }
}
async function save(image: sharp.Sharp, output: string): Promise<void> {
  await image
    .autoOrient()
    .resize({ width: 1920, height: 1920, fit: 'inside', withoutEnlargement: true })
    .webp({ quality: 80, effort: 3 })
    .timeout({ seconds: 25 })
    .toFile(output);
}
void main().catch(() => {
  process.exitCode = 1;
});
