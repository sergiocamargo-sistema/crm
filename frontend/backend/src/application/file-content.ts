import { ATTACHMENT_TYPES } from '../../../src/app/features/requests/models/attachment-files';
import { ApplicationError } from './error';

/** Verificação de assinatura/formato. Não equivale a análise antimalware. */
export function verifiedContentType(name: string, data: Uint8Array): string {
  const extension = name.split('.').at(-1)?.toLowerCase() as keyof typeof ATTACHMENT_TYPES;
  const type = ATTACHMENT_TYPES[extension];
  if (!type) return reject();
  const bytes = Buffer.from(data);
  const starts = (...signature: number[]): boolean =>
    signature.every((value, index) => data[index] === value);
  const ascii = (text: string, offset = 0): boolean =>
    bytes.subarray(offset, offset + text.length).toString('ascii') === text;
  let valid = false;
  switch (extension) {
    case 'jpg':
    case 'jpeg':
      valid = starts(0xff, 0xd8, 0xff);
      break;
    case 'png':
      valid = starts(137, 80, 78, 71, 13, 10, 26, 10);
      break;
    case 'gif':
      valid = ascii('GIF87a') || ascii('GIF89a');
      break;
    case 'webp':
      valid = ascii('RIFF') && ascii('WEBP', 8);
      break;
    case 'avif':
    case 'heic':
    case 'heif':
      valid =
        ascii('ftyp', 4) &&
        /avif|avis|heic|heix|hevc|hevx|mif1|msf1/u.test(bytes.subarray(8, 40).toString('ascii'));
      break;
    case 'pdf':
      valid = ascii('%PDF-');
      break;
    case 'zip': {
      // Confere o contêiner sem extrair ou executar os arquivos internos.
      const end = bytes.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
      if (
        (starts(0x50, 0x4b, 3, 4) || starts(0x50, 0x4b, 5, 6)) &&
        end >= 0 &&
        end + 22 <= bytes.length
      ) {
        const entries = bytes.readUInt16LE(end + 10);
        const directorySize = bytes.readUInt32LE(end + 12);
        const directoryOffset = bytes.readUInt32LE(end + 16);
        valid =
          bytes.readUInt16LE(end + 4) === 0 &&
          bytes.readUInt16LE(end + 6) === 0 &&
          bytes.readUInt16LE(end + 8) === entries &&
          entries !== 0xffff &&
          directoryOffset + directorySize === end &&
          end + 22 + bytes.readUInt16LE(end + 20) === bytes.length &&
          (entries === 0
            ? directorySize === 0 && directoryOffset === 0
            : directorySize >= 46 && ascii('PK\u0001\u0002', directoryOffset));
      }
      break;
    }
    case 'doc':
    case 'xls':
    case 'ppt':
      valid = starts(0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1);
      break;
    case 'docx':
    case 'xlsx':
    case 'pptx': {
      const folder = extension === 'docx' ? 'word/' : extension === 'xlsx' ? 'xl/' : 'ppt/';
      valid =
        starts(0x50, 0x4b, 3, 4) &&
        bytes.includes(Buffer.from('[Content_Types].xml')) &&
        bytes.includes(Buffer.from(folder));
      break;
    }
    case 'odt':
    case 'ods':
    case 'odp':
      valid = starts(0x50, 0x4b, 3, 4) && bytes.includes(Buffer.from(type.mime));
      break;
    case 'rtf':
      valid = ascii('{\\rtf');
      break;
    case 'html':
    case 'htm': {
      try {
        let text: string;
        try {
          text = new TextDecoder('utf-8', { fatal: true }).decode(data);
        } catch {
          text = new TextDecoder('windows-1252').decode(data);
        }
        valid = !text.includes('\u0000') && /<\s*(?:!doctype\s+html|html)\b/iu.test(text);
      } catch {
        valid = false;
      }
      break;
    }
    case 'txt':
    case 'csv': {
      try {
        const text = new TextDecoder('utf-8', { fatal: true }).decode(data);
        valid =
          !text.includes('\u0000') &&
          !/<\s*(?:!doctype\s+html|html|script|svg|iframe)\b/iu.test(text);
      } catch {
        valid = false;
      }
      break;
    }
    case 'mp3':
      valid = ascii('ID3') || (data[0] === 0xff && (data[1]! & 0xe0) === 0xe0);
      break;
    case 'aac':
      valid = data[0] === 0xff && (data[1]! & 0xf6) === 0xf0;
      break;
    case 'm4a':
    case '3gp':
      valid = ascii('ftyp', 4);
      break;
    case 'mp4':
      valid =
        data.length >= 16 &&
        ascii('ftyp', 4) &&
        bytes.readUInt32BE(0) >= 16 &&
        bytes.readUInt32BE(0) <= data.length &&
        /isom|iso[2-9]|mp4[12]|avc1|M4V |dash/u.test(
          bytes.subarray(8, Math.min(bytes.readUInt32BE(0), 64)).toString('ascii'),
        );
      break;
    case 'mov': {
      const firstAtomSize = bytes.length >= 8 ? bytes.readUInt32BE(0) : 0;
      valid =
        firstAtomSize >= 8 &&
        firstAtomSize <= bytes.length &&
        ((ascii('ftyp', 4) &&
          firstAtomSize >= 16 &&
          bytes.subarray(8, Math.min(firstAtomSize, 64)).includes(Buffer.from('qt  '))) ||
          ascii('moov', 4));
      break;
    }
    case 'wav':
      valid = ascii('RIFF') && ascii('WAVE', 8);
      break;
    case 'ogg':
    case 'oga':
    case 'opus':
      valid = ascii('OggS');
      break;
    case 'webm':
      valid = starts(0x1a, 0x45, 0xdf, 0xa3);
      break;
    case 'flac':
      valid = ascii('fLaC');
      break;
    case 'amr':
      valid = ascii('#!AMR');
      break;
    case 'aif':
    case 'aiff':
      valid = ascii('FORM') && (ascii('AIFF', 8) || ascii('AIFC', 8));
      break;
  }
  if (!valid) return reject();
  return type.mime;
}
function reject(): never {
  throw new ApplicationError(
    400,
    'INVALID_FILE_CONTENT',
    'O conteúdo do arquivo não corresponde ao formato informado.',
  );
}
