import { AiAssistError } from './AiAssistErrors.mjs'

/**
 * Builds the Ollama chat messages for each assistant action.
 *
 * Two kinds of actions:
 *  - "edit" actions answer with LaTeX only, which the editor puts in place of
 *    the selection (or inserts at the cursor).
 *  - "answer" actions answer with Markdown for the user to read; LaTeX code
 *    goes in ```latex blocks that the user can insert.
 */

const LANGUAGE_NAMES = {
  ca: 'Catalan',
  cs: 'Czech',
  da: 'Danish',
  de: 'German',
  en: 'English',
  es: 'Spanish',
  fi: 'Finnish',
  fr: 'French',
  it: 'Italian',
  ja: 'Japanese',
  ko: 'Korean',
  nl: 'Dutch',
  no: 'Norwegian',
  pl: 'Polish',
  pt: 'Portuguese',
  ru: 'Russian',
  sv: 'Swedish',
  tr: 'Turkish',
  uk: 'Ukrainian',
  zh: 'Chinese',
  'zh-CN': 'Chinese',
}

export function languageName(code) {
  if (!code || typeof code !== 'string') return 'English'
  return LANGUAGE_NAMES[code] || LANGUAGE_NAMES[code.split(/[-_]/)[0]] || code
}

const BASE = `You are an expert academic writing assistant and LaTeX expert, built into a LaTeX editor (Overleaf).
You help the user to write and fix LaTeX documents.`

const EDIT_RULES = `Rules for your answer:
- Answer ONLY with the resulting LaTeX text, which will replace the original text in the document as is.
- Do not add explanations, comments, notes, greetings or Markdown code fences.
- Keep every LaTeX command, environment, label, reference, citation and math expression working: do not remove or rename \\label, \\ref, \\cite keys.
- Keep the language of the original text unless you are asked to translate it.
- Keep the line structure and indentation style of the original when possible.`

const EDIT_TASKS = {
  improve:
    'Improve the writing of the text: clarity, flow, style and word choice, keeping its meaning and its approximate length.',
  proofread:
    'Fix the spelling, grammar and punctuation mistakes of the text. Change nothing else.',
  shorten:
    'Make the text more concise, about half as long, keeping its key points.',
  expand:
    'Expand the text with more detail and explanation, keeping its style. Do not invent data, results or references.',
  paraphrase: 'Paraphrase the text: same meaning, different wording.',
  formal: 'Rewrite the text with a more formal, academic tone.',
  simplify:
    'Rewrite the text with simpler words and shorter sentences, keeping its meaning.',
}

const GENERATE_KINDS = {
  table:
    'a LaTeX table (a table environment with a tabular, \\centering, \\caption and \\label; use booktabs rules: \\toprule, \\midrule, \\bottomrule)',
  equation:
    'a LaTeX equation (an equation or align environment, or inline math if it is a short expression)',
  figure:
    'a LaTeX figure (a figure environment with \\centering, \\includegraphics or a TikZ picture, \\caption and \\label)',
  list: 'a LaTeX itemize or enumerate list',
  any: 'LaTeX code',
}

function _text(value, name, { required = true, max } = {}) {
  if (value == null || value === '') {
    if (required) {
      throw new AiAssistError('invalid_request', `missing ${name}`)
    }
    return ''
  }
  if (typeof value !== 'string') {
    throw new AiAssistError('invalid_request', `invalid ${name}`)
  }
  if (max && value.length > max) {
    throw new AiAssistError('too_long', `${name} is too long`)
  }
  return value
}

// keeps the end of the text before the cursor and the start of the text after
function _context(before, after, max) {
  const half = Math.floor(max / 2)
  return {
    before: (before || '').slice(-half),
    after: (after || '').slice(0, half),
  }
}

function _contextBlock({ before, after }) {
  if (!before && !after) return ''
  return `\n\nContext of the document, for reference only (do not repeat it):\n<before>\n${before}\n</before>\n<after>\n${after}\n</after>`
}

function _edit(task, text, context) {
  return [
    { role: 'system', content: `${BASE}\n\n${EDIT_RULES}` },
    {
      role: 'user',
      content: `${task}${_contextBlock(context)}\n\nText:\n<text>\n${text}\n</text>`,
    },
  ]
}

function _answerSystem(uiLanguage) {
  return `${BASE}
Answer in ${languageName(uiLanguage)}, unless the user writes to you in another language.
Use Markdown. Put LaTeX code in \`\`\`latex fenced code blocks, so that the user can insert them in the document. Be concise.`
}

/**
 * @param {Object} params request body
 * @param {Object} limits
 * @param {number} limits.maxInputChars largest selection / input
 * @param {number} limits.maxContextChars largest document context
 * @returns {{kind: 'edit'|'answer', messages: Array<{role: string, content: string}>}}
 */
export function buildPrompt(params, { maxInputChars, maxContextChars }) {
  const { action } = params || {}
  const context = _context(
    _text(params.before, 'before', { required: false }),
    _text(params.after, 'after', { required: false }),
    maxContextChars
  )

  if (Object.hasOwn(EDIT_TASKS, action)) {
    const text = _text(params.text, 'text', { max: maxInputChars })
    return { kind: 'edit', messages: _edit(EDIT_TASKS[action], text, context) }
  }

  switch (action) {
    case 'translate': {
      const text = _text(params.text, 'text', { max: maxInputChars })
      const language = languageName(
        _text(params.language, 'language', { max: 40 })
      )
      return {
        kind: 'edit',
        messages: _edit(
          `Translate the text to ${language}. Translate only the prose, not the LaTeX commands, labels or keys.`,
          text,
          context
        ),
      }
    }

    case 'custom': {
      const text = _text(params.text, 'text', { max: maxInputChars })
      const instruction = _text(params.instruction, 'instruction', {
        max: 2000,
      })
      return {
        kind: 'edit',
        messages: _edit(
          `Rewrite the text following this instruction of the user: ${instruction}`,
          text,
          context
        ),
      }
    }

    case 'complete': {
      if (!context.before.trim()) {
        throw new AiAssistError('invalid_request', 'nothing to continue')
      }
      return {
        kind: 'edit',
        messages: [
          { role: 'system', content: `${BASE}\n\n${EDIT_RULES}` },
          {
            role: 'user',
            content: `Continue writing the document from the cursor position with one or two sentences (or the code that is expected there), in the same language and style. Answer only with the new text to insert at the cursor; do not repeat the text before it.\n\nText before the cursor:\n<before>\n${context.before}\n</before>\n\nText after the cursor:\n<after>\n${context.after}\n</after>`,
          },
        ],
      }
    }

    case 'generate': {
      const description = _text(params.instruction, 'instruction', {
        max: maxInputChars,
      })
      const kind = Object.hasOwn(GENERATE_KINDS, params.generateKind)
        ? params.generateKind
        : 'any'
      return {
        kind: 'edit',
        messages: [
          { role: 'system', content: `${BASE}\n\n${EDIT_RULES}` },
          {
            role: 'user',
            content: `Write ${GENERATE_KINDS[kind]} to insert in the document at the cursor, from this description of the user:\n<description>\n${description}\n</description>\nIf the code needs packages that may not be loaded, add a LaTeX comment at the start naming them (for example: % needs \\usepackage{booktabs}).${_contextBlock(context)}`,
          },
        ],
      }
    }

    case 'explain': {
      const text = _text(params.text, 'text', { max: maxInputChars })
      return {
        kind: 'answer',
        messages: [
          { role: 'system', content: _answerSystem(params.uiLanguage) },
          {
            role: 'user',
            content: `Explain this fragment of my LaTeX document: what it means and, if it is LaTeX code, what it does.\n\n\`\`\`latex\n${text}\n\`\`\``,
          },
        ],
      }
    }

    case 'fix_error': {
      const log = _text(params.log, 'log', { max: 8000 })
      const snippet = _text(params.text, 'text', {
        required: false,
        max: maxInputChars,
      })
      const file = _text(params.file, 'file', { required: false, max: 500 })
      const content = snippet
        ? `Lines of ${file || 'the document'} around the error (they are numbered for reference; the numbers are not part of the file):\n\`\`\`\n${_numbered(snippet, params.firstLine)}\n\`\`\`\n\nExplain briefly the cause of the error and how to fix it. Then write the corrected version of ALL these lines, without line numbers, in one \`\`\`latex block: it will replace the lines shown above in the document. If the fix belongs somewhere else (for example the preamble), say so and show only the code to add.`
        : 'Explain briefly the cause of the error and how to fix it, with the corrected LaTeX code in a ```latex block if it applies.'
      return {
        kind: 'answer',
        messages: [
          { role: 'system', content: _answerSystem(params.uiLanguage) },
          {
            role: 'user',
            content: `My LaTeX document does not compile. The compiler reports:\n\`\`\`\n${log}\n\`\`\`\n\n${content}`,
          },
        ],
      }
    }

    case 'chat': {
      const messages = params.messages
      if (!Array.isArray(messages) || messages.length === 0) {
        throw new AiAssistError('invalid_request', 'missing messages')
      }
      if (messages.length > 50) {
        throw new AiAssistError('too_long', 'too many messages')
      }
      const history = messages.map((m, i) => {
        if (
          !m ||
          (m.role !== 'user' && m.role !== 'assistant') ||
          typeof m.content !== 'string'
        ) {
          throw new AiAssistError('invalid_request', `invalid message ${i}`)
        }
        return { role: m.role, content: m.content }
      })
      if (history.at(-1).role !== 'user') {
        throw new AiAssistError('invalid_request', 'last message must be user')
      }
      const total = history.reduce((sum, m) => sum + m.content.length, 0)
      if (total > maxInputChars * 2) {
        throw new AiAssistError('too_long', 'conversation is too long')
      }
      const selection = _text(params.text, 'text', {
        required: false,
        max: maxInputChars,
      })
      const file = _text(params.file, 'file', { required: false, max: 500 })
      let system = _answerSystem(params.uiLanguage)
      if (context.before || context.after) {
        system += `\n\nThe user is editing the file ${file || ''}. Its content around the cursor (marked with <<<CURSOR>>>) is:\n<document>\n${context.before}<<<CURSOR>>>${context.after}\n</document>`
      }
      if (selection) {
        system += `\n\nThe user has selected this text:\n<selection>\n${selection}\n</selection>`
      }
      return {
        kind: 'answer',
        messages: [{ role: 'system', content: system }, ...history],
      }
    }

    default:
      throw new AiAssistError('invalid_request', 'unknown action')
  }
}

function _numbered(text, firstLine) {
  const start = Number.isInteger(firstLine) && firstLine > 0 ? firstLine : 1
  return text
    .split('\n')
    .map((line, i) => `${String(start + i).padStart(4)}| ${line}`)
    .join('\n')
}

export const ACTIONS = [
  ...Object.keys(EDIT_TASKS),
  'translate',
  'custom',
  'complete',
  'generate',
  'explain',
  'fix_error',
  'chat',
]
