/**
 * Who is asking Savant.
 *
 * The question leaves the phone as the person typed it (the input's usual
 * trimming aside). The audience rides a
 * separate request field — `client_context` — which the server validates and feeds only
 * into how it words the answer: plain everyday words for someone on a phone, in the
 * language of the question, no code or command lines unless asked. Tool planning and
 * the documentation search never see it, so the same question gathers the same data
 * from every surface — and the docs lookup is no longer diluted by audience words
 * appended to the query (the hack this constant replaced).
 */
import type { MCPChatRequest } from '@/src/types/api';

/** What this app declares itself as on every Savant request. */
export const SAVANT_CLIENT_CONTEXT = 'mobile' as const satisfies NonNullable<
    MCPChatRequest['client_context']
>;
