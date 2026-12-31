type Line = { text: string; start: number; end: number; speaker?: string };

/** A short affirmative inside a question can refer to that question. Use
 * the outer interval only for context. Leave both speakers' words and
 * times on their own tracks. Never detach a denial or a second answer. */
export function shortReplyInside(question: Line, reply: Line) {
  return question.start < reply.start && reply.end < question.end &&
    reply.end > reply.start && reply.end - reply.start <= .9 &&
    (!reply.speaker || !question.speaker || reply.speaker !== question.speaker) &&
    /[?？؟][”’»"'）)\]]*$/u.test(question.text.trim()) &&
    /^(?:yes|yeah|yep|हाँ|हां|जी|sì|sí|oui|ja|sim|ναι)[.!।…]?$/iu.test(reply.text.trim().normalize("NFC"));
}
