import type { UIMessage } from 'ai';
import { splitFollowUps } from './followUps';

/**
 * Extracts the visible assistant response text for clipboard copying.
 * Strips internal `<follow_ups>...</follow_ups>` blocks and joins multiple text parts.
 */
export function extractCopyableResponse(message: Pick<UIMessage, 'parts'>): string {
  return message.parts
    .filter((p): p is Extract<UIMessage['parts'][number], { type: 'text' }> => p.type === 'text')
    .map((p) => splitFollowUps(p.text).body.trim())
    .filter(Boolean)
    .join('\n\n');
}

/**
 * Converts markdown reply text into clean, natural plain text suitable for browser speech synthesis.
 * Removes `<follow_ups>`, markdown punctuation, code fences, table pipes, and raw URLs.
 */
export function markdownToSpeechText(markdown: string): string {
  const body = splitFollowUps(markdown).body;
  if (!body.trim()) return '';

  return body
    // Replace multi-line fenced code blocks with a brief spoken placeholder.
    .replace(/```[\s\S]*?```/g, ' Code snippet omitted. ')
    // Inline code: keep content without backticks.
    .replace(/`([^`]+)`/g, '$1')
    // Markdown links: speak the label, not the URL.
    .replace(/!\[([^\]]*)\]\([^)]+\)/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    // Raw URLs are noisy when read aloud character-by-character.
    .replace(/https?:\/\/\S+/gi, '')
    // Table separator rows like | --- | :---: |
    .replace(/^\s*\|?(?:\s*:?-{2,}:?\s*\|)+\s*$/gm, ' ')
    // Strip leading/trailing table pipes, then convert inner cell pipes to comma pauses.
    .replace(/^\s*\||\|\s*$/gm, '')
    .replace(/\|/g, ', ')
    // Headings, blockquotes, horizontal rules, list markers.
    .replace(/^\s{0,3}(?:#{1,6}\s+|>\s*|[-*_]{3,}\s*)/gm, '')
    .replace(/^\s*(?:[-*+•]|\d+[.)])\s+/gm, '')
    // Emphasis and strikethrough markers.
    .replace(/(\*\*|__|~~|\*|_)/g, '')
    // Collapse excess whitespace and stray comma runs from tables.
    .replace(/\s+,\s*/g, ', ')
    .replace(/(?:,\s*){2,}/g, ', ')
    .replace(/\s*\n+\s*/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .replace(/,\s*([.?!])/g, '$1')
    .trim();
}

/** Extracts speech-ready text from an assistant UIMessage. */
export function extractSpeakableResponse(message: Pick<UIMessage, 'parts'>): string {
  return markdownToSpeechText(extractCopyableResponse(message));
}

/** Extracts editable plain text from a user UIMessage. */
export function editableUserText(message: Pick<UIMessage, 'parts'>): string {
  return message.parts
    .filter((p): p is Extract<UIMessage['parts'][number], { type: 'text' }> => p.type === 'text')
    .map((p) => p.text)
    .join('\n')
    .trim();
}
