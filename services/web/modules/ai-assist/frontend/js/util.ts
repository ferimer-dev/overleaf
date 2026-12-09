/**
 * Removes the Markdown code fences that some models add around their answer,
 * even when they are told not to.
 */
export function cleanEditAnswer(answer: string) {
  let text = answer.replace(/^\s*\n/, '').replace(/\s+$/, '')
  const fenced = text.match(/^```[a-zA-Z]*[ \t]*\n([\s\S]*?)\n?```$/)
  if (fenced) {
    text = fenced[1]
  }
  text = text.replace(/^<text>\n?/, '').replace(/\n?<\/text>$/, '')
  return text
}

export type AnswerPart =
  | { type: 'text'; content: string }
  | { type: 'code'; language: string; content: string; complete: boolean }

/**
 * Splits a Markdown answer in text and fenced code blocks. The last block
 * may still be open while the answer is streamed.
 */
export function splitAnswer(answer: string): AnswerPart[] {
  const parts: AnswerPart[] = []
  const rx = /```([\w+-]*)[ \t]*\n([\s\S]*?)(?:\n?```|$)/g
  let last = 0
  let match
  while ((match = rx.exec(answer)) !== null) {
    if (match.index > last) {
      parts.push({ type: 'text', content: answer.slice(last, match.index) })
    }
    const complete = match[0].endsWith('```') && match[0].length > 3
    parts.push({
      type: 'code',
      language: match[1] || '',
      content: match[2],
      complete,
    })
    last = rx.lastIndex
    if (match[0].length === 0) break
  }
  if (last < answer.length) {
    parts.push({ type: 'text', content: answer.slice(last) })
  }
  return parts.filter(p => p.type === 'code' || p.content.trim())
}

/**
 * The first LaTeX (or untagged) code block of an answer.
 */
export function firstCodeBlock(answer: string) {
  const block = splitAnswer(answer).find(
    p =>
      p.type === 'code' &&
      ['', 'latex', 'tex'].includes(p.language.toLowerCase())
  )
  return block?.content ?? null
}
