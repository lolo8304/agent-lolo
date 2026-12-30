import type Anthropic from '@anthropic-ai/sdk';
import { sanitizeTerminalText } from '../console/sanitize.ts';

function plain(text: string): string {
  return sanitizeTerminalText(text).replace(/\s+/gu, ' ').trim();
}

function textContent(content: Anthropic.MessageParam['content']): string {
  if (typeof content === 'string') return content;
  const texts: string[] = [];
  for (const block of content) if (block.type === 'text') texts.push(block.text);
  return texts.join(' ');
}

/** A local, bounded excerpt avoids an extra model call or changing the conversation. */
export function sessionTitle(messages: readonly Anthropic.MessageParam[]): string | undefined {
  const answer = messages.at(-1);
  if (answer?.role !== 'assistant' || !plain(textContent(answer.content))) return undefined;
  if (Array.isArray(answer.content) && answer.content.some(block => block.type === 'tool_use')) return undefined;
  const question = messages.find(message => message.role === 'user' && plain(textContent(message.content)));
  if (!question) return undefined;
  const text = plain(textContent(question.content));
  const characters = [...new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(text)].map(part => part.segment);
  if (characters.length <= 64 && text.length <= 256) return text;
  const shortened = characters.slice(0, 63);
  while (shortened.join('').length > 255) shortened.pop();
  const prefix = shortened.join('');
  if (!prefix) return 'New session';
  const boundary = prefix.lastIndexOf(' ');
  return `${(boundary >= 32 ? prefix.slice(0, boundary) : prefix).trimEnd()}…`;
}

export function formatSession(session: { id: string; title?: string; updatedAt: string; model: string; cwd: string }): string {
  const date = new Intl.DateTimeFormat('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric' }).format(new Date(session.updatedAt));
  return `${date} - ${plain(session.title ?? 'Untitled session')} (${plain(session.id)}) ${plain(session.model)} ${plain(session.cwd)}`;
}

export function hasQuestion(messages: readonly Anthropic.MessageParam[]): boolean {
  return messages.some(message => message.role === 'user' && Boolean(plain(textContent(message.content))));
}

export function hasCompletedExchange(messages: readonly Anthropic.MessageParam[]): boolean {
  let question = false;
  for (const message of messages) {
    if (message.role === 'user' && plain(textContent(message.content))) question = true;
    if (question && message.role === 'assistant' && plain(textContent(message.content))
      && !(Array.isArray(message.content) && message.content.some(block => block.type === 'tool_use'))) return true;
  }
  return false;
}
