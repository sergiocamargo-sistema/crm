import type { LabelFormat } from './label-print';

export const ENVELOPE_SIZES = [
  { id: 'dl', name: 'DL (220 × 110 mm)', width: 220, height: 110 },
  { id: 'c6', name: 'C6 (162 × 114 mm)', width: 162, height: 114 },
  { id: 'c5', name: 'C5 (229 × 162 mm)', width: 229, height: 162 },
  { id: 'c4', name: 'C4 (324 × 229 mm)', width: 324, height: 229 },
] as const;

export const INITIAL_ENVELOPE = {
  size: 'dl',
  width: 220,
  height: 110,
  left: 85,
  top: 50,
  right: 12,
  bottom: 12,
};

export type EnvelopeSettings = typeof INITIAL_ENVELOPE;

export function envelopeFormat(settings: EnvelopeSettings): LabelFormat {
  return {
    id: 'envelope',
    name: 'Envelope',
    origin: 'custom',
    source: '',
    version: 0,
    paperWidth: settings.width,
    paperHeight: settings.height,
    width: settings.width - settings.left - settings.right,
    height: settings.height - settings.top - settings.bottom,
    left: settings.left,
    top: settings.top,
    gapX: 0,
    gapY: 0,
    columns: 1,
    rows: 1,
  };
}
