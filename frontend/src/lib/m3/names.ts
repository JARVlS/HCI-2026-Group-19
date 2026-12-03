/**
 * Node names (ADR-18): every node of a tree is one student prompt, shown by a short title, so every
 * branch has a proper name. M3 has no naming rule (SPEC §3.7); its hand-written titles are noun
 * phrases of 1–5 words, at most 31 characters ("Vanishing gradients", "Adam vs. SGD", "Chain rule:
 * 2-layer example"). The rule here:
 *   - a noun phrase of 1–5 words about the subject matter, sentence case, at most MAX_TITLE chars;
 *   - never generic ("Side questions", "Other", "Follow-up", "Question", "Answer", …);
 *   - unique among the chat's titles where possible.
 * The judge proposes the title; `cleanTitle` validates it and, when it is empty or generic, derives
 * one from the prompt's content words (or, for a bare "why?", from what the tutor had just said).
 */

export const MAX_TITLE = 34;
const MAX_WORDS = 5;

/** Words that make a title generic when they are all it has (compared in lowercase, without punctuation). */
const GENERIC = new Set(
  [
    'side question',
    'side questions',
    'other',
    'others',
    'other questions',
    'misc',
    'miscellaneous',
    'general',
    'general question',
    'follow up',
    'follow ups',
    'followup',
    'follow up question',
    'question',
    'questions',
    'a question',
    'answer',
    'answers',
    'reply',
    'response',
    'topic',
    'new topic',
    'subject',
    'untitled',
    'new chat',
    'chat',
    'prompt',
    'message',
    'help',
    'request',
    'clarification',
    'explanation',
    'more',
    'more details',
    'details',
    'continued',
    'continuation',
    'small talk',
    'thanks',
    'ok',
    'yes',
    'no',
    'why',
    'how',
    'what',
  ].map((s) => s.replace(/[^a-z ]/g, '')),
);

/** Function words and conversational filler: never the content of a title. */
const STOP = new Set(
  (
    'a an the and or but if then so of to in on at by for with from into onto about as is are was were be been being am do does did done ' +
    'have has had having i me my mine we us our you your yours he she it its they them their this that these those there here ' +
    'what which who whom whose why how when where whether can could would should will shall may might must ' +
    'please pls thanks thank ok okay yes no not just also really very quite much many more most some any all each every ' +
    'explain explaining tell show give write make help understand know think mean means meant get got want need let like ' +
    'again still even only same other another such than too up down out over under again further once ' +
    'summary summarize summarise quick short brief simple simply example examples step steps way ways thing things stuff ' +
    'question questions answer answers hi hello hey sure right correct wrong idea use using used work works'
  ).split(/\s+/),
);

/** Leading phrases that carry no subject ("what is", "can you explain", "I think"). */
const OPENERS = /^(?:(?:so|and|but|ok(?:ay)?|well|hmm+|wait|also)[,\s]+)*(?:(?:can|could|would|will) you (?:please )?(?:explain|tell me|show me|walk me through|help me (?:understand|with)|give me|write(?: me)?|describe)|please (?:explain|describe)|explain|describe|tell me(?: about)?|walk me through|give me|write me|i (?:think|guess|believe|suppose)|what(?:'s| is| are| does| do)|how (?:do|does|can|should|would|is|are)|why (?:do|does|is|are|would)|is it true that|is it)\s+/i;

const words = (s: string) => s.match(/[\p{L}\p{N}][\p{L}\p{N}'’.+#-]*/gu) ?? [];

/** Lowercase, letters and spaces only: for comparing titles. */
export const titleKey = (s: string) =>
  s
    .toLowerCase()
    .replace(/[-_/]+/g, ' ')
    .replace(/[^\p{L}\p{N} ]/gu, '')
    .replace(/\s+/g, ' ')
    .trim();

export function isGeneric(title: string): boolean {
  const k = titleKey(title);
  if (!k) return true;
  if (GENERIC.has(k)) return true;
  // "Side question 2", "Other (3)", "Follow-up question about it": generic words plus filler only.
  const content = words(k).filter((w) => !STOP.has(w) && !/^\d+$/.test(w) && !GENERIC.has(w) && !['side', 'follow', 'followup'].includes(w));
  return content.length === 0;
}

/**
 * Sentence case: the first letter goes up; the rest stays as written, so names and acronyms keep
 * their case (ReLU, SGD, French Revolution). The judge is asked for sentence case.
 */
const sentenceCase = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** At most MAX_WORDS words and MAX_TITLE characters, cut at a word boundary. */
function fit(s: string): string {
  let ws = s.split(' ').filter(Boolean).slice(0, MAX_WORDS);
  while (ws.length > 1 && ws.join(' ').length > MAX_TITLE) ws = ws.slice(0, -1);
  let out = ws.join(' ');
  if (out.length > MAX_TITLE) out = out.slice(0, MAX_TITLE - 1).trimEnd() + '…';
  // A title does not end on a joining word ("Adam and").
  return out.replace(/\s+(?:and|or|of|for|with|vs\.?|in|on|to|the|a|an|&|:)$/i, '');
}

/** The subject words of a text, in order, without openers and filler. */
export function contentWords(text: string): string[] {
  let t = text.replace(/\s+/g, ' ').trim();
  for (let i = 0; i < 3; i++) t = t.replace(OPENERS, '');
  return words(t).filter((w) => !STOP.has(w.toLowerCase().replace(/[’']s$/, '')) && w.length > 1);
}

/** A title from a prompt's own words; null when it has none (a bare "why?"). */
export function titleFromText(text: string): string | null {
  const ws = contentWords(text).slice(0, 4);
  if (!ws.length) return null;
  const t = fit(sentenceCase(ws.join(' ')));
  return isGeneric(t) ? null : t;
}

/**
 * The title a node gets: the judge's when it is a proper name, else one derived from the prompt,
 * else from what the tutor had just said (a short answer is named after the topic), else from
 * the parent node. Never generic and never empty.
 */
export function cleanTitle(raw: string | null | undefined, text: string, context?: { before?: string; fallback?: string }): string {
  const given = (raw ?? '')
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/^[\s"'“”‘’`*#>-]+|[\s"'“”‘’`*.?!,;:]+$/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (given && !isGeneric(given)) return fit(sentenceCase(given));
  const fromText = titleFromText(text);
  if (fromText) return fromText;
  const fromBefore = context?.before ? titleFromText(context.before.split(/(?<=[.?!])\s+/).slice(-2).join(' ')) : null;
  if (fromBefore) return fromBefore;
  if (context?.fallback && !isGeneric(context.fallback)) {
    // "why?" under "Weight decay" → "Why: weight decay"; "yes" → the topic itself.
    const ask = text.trim().match(/^(why|how|what|when|where|which)\b/i)?.[1];
    return fit(ask ? `${sentenceCase(ask.toLowerCase())}: ${context.fallback.charAt(0).toLowerCase()}${context.fallback.slice(1)}` : context.fallback);
  }
  // Nothing to name it after: the prompt itself, cut (still specific, never a generic word).
  const raw2 = fit(text.replace(/\s+/g, ' ').trim());
  return raw2 || 'Untitled prompt';
}

/**
 * Make `title` differ from the titles already in the chat: add a word of the prompt the title
 * lacks, else a number ("Learning rate (2)").
 */
export function uniqueTitle(title: string, taken: string[], text: string): string {
  const keys = new Set(taken.map(titleKey));
  if (!keys.has(titleKey(title))) return title;
  const have = new Set(titleKey(title).split(' '));
  for (const w of contentWords(text)) {
    if (have.has(w.toLowerCase())) continue;
    const t = fit(`${title} ${w.toLowerCase() === w ? w : w}`);
    if (!keys.has(titleKey(t)) && t.length > title.length) return t;
  }
  for (let i = 2; i < 50; i++) {
    const t = `${fit(title).slice(0, MAX_TITLE - 4)} (${i})`;
    if (!keys.has(titleKey(t))) return t;
  }
  return title;
}
