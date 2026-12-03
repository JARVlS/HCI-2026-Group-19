const QUIZ_REQUEST = /\b(quiz|test) me\b|\bask me\b/i;

/**
 * Is this message an answer to the pending quiz question rather than a new request? It routes the
 * quiz flow and tells the analysis; it says nothing about who did the thinking (only the model
 * judges that). Generic fallback; a provider that knows its concepts can do better
 * (`Provider.isQuizAnswer`).
 */
export function looksLikeQuizAnswer(text: string, quizId: string | null): boolean {
  return Boolean(quizId) && !QUIZ_REQUEST.test(text);
}
