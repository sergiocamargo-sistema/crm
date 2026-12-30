import { Component, computed, input } from '@angular/core';
import { RichTextComponent } from '../../../../shared/components/rich-text/rich-text.component';

interface TextPart {
  readonly text: string;
  readonly bold?: boolean;
  readonly italic?: boolean;
  readonly strike?: boolean;
  readonly code?: boolean;
}

function formattedParts(text: string, style: Omit<TextPart, 'text'> = {}): readonly TextPart[] {
  const result: TextPart[] = [];
  const expression = /```([\s\S]+?)```|\*([^*\n]+)\*|_([^_\n]+)_|~([^~\n]+)~|`([^`\n]+)`/gu;
  let offset = 0;
  for (const match of text.matchAll(expression)) {
    if (match.index > offset) result.push({ text: text.slice(offset, match.index), ...style });
    if (match[1] !== undefined || match[5] !== undefined)
      result.push({ text: match[1] ?? match[5], code: true });
    else if (match[2] !== undefined)
      result.push(...formattedParts(match[2], { ...style, bold: true }));
    else if (match[3] !== undefined)
      result.push(...formattedParts(match[3], { ...style, italic: true }));
    else if (match[4] !== undefined)
      result.push(...formattedParts(match[4], { ...style, strike: true }));
    offset = match.index + match[0].length;
  }
  if (offset < text.length) result.push({ text: text.slice(offset), ...style });
  return result;
}

/** Prévia sem HTML recebido do modelo; o texto original segue para o WhatsApp. */
@Component({
  selector: 'app-whatsapp-text',
  imports: [RichTextComponent],
  templateUrl: './whatsapp-text.component.html',
  styleUrl: './whatsapp-text.component.scss',
})
export class WhatsAppTextComponent {
  readonly text = input.required<string>();
  protected readonly lines = computed(() => {
    const lines: TextPart[][] = [[]];
    for (const part of formattedParts(this.text())) {
      part.text.split('\n').forEach((text, index) => {
        if (index) lines.push([]);
        lines[lines.length - 1].push({ ...part, text });
      });
    }
    return lines.map((parts) => {
      const first = parts[0];
      const list = first && !first.code ? /^(?:[-*]\s|\d{1,2}\.\s)/u.exec(first.text) : null;
      const quote = first && !first.code ? /^>\s/u.exec(first.text) : null;
      const prefix = quote?.[0] ?? list?.[0] ?? '';
      return {
        kind: quote ? 'quote' : list ? 'list' : 'text',
        prefix: list?.[0].replace(/^[-*]/u, '•') ?? '',
        parts: prefix
          ? [{ ...first, text: first.text.slice(prefix.length) }, ...parts.slice(1)]
          : parts,
      };
    });
  });
}
