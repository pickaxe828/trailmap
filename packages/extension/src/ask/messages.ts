import { z } from 'zod';

export const ASK_MESSAGE = 'trailmap.ask';
export const AskRequest = z.object({ type: z.literal(ASK_MESSAGE), question: z.string() });
export const MAX_ASK_QUESTION = 300;
export const NOTHING_IN_YOUR_EXPEDITIONS = 'Nothing in your Expeditions answers this.';

/** A source the answer rests on: always something that was actually sent. Chat conversations have no address of their own. */
export type AskCitation = { kind: 'page' | 'expedition'; id: string; title: string; href?: string };

export type AskReply =
  | { status: 'answered'; answer: string; citations: AskCitation[] }
  | { status: 'nothing' }
  | { status: 'error'; code: string; message: string };

export async function askFromTrails(question: string): Promise<AskReply> {
  const reply: AskReply | undefined = await chrome.runtime.sendMessage({ type: ASK_MESSAGE, question } satisfies z.input<typeof AskRequest>);
  return reply ?? { status: 'error', code: 'internal', message: 'Trailmap could not answer that.' };
}
