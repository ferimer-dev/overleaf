import { AiAssistError } from './AiAssistErrors.mjs'
import { AGENT_INSTRUCTIONS, TOOLS, TOOL_NAMES } from './AiAssistTools.mjs'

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

const TOOLS_REMINDER =
  'Remember: make the changes that the user asks for in the files with your tools (the user reviews each one); do not only show them, and do not say that you changed something unless the tool confirmed it.'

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

function _answerSystem(uiLanguage, { tools = false } = {}) {
  const language = `Answer in ${languageName(uiLanguage)}, unless the user writes to you in another language.`
  if (tools) {
    return `${BASE}
${language}
Use Markdown. Be concise. Change the project with your tools; use \`\`\`latex code blocks only to show examples that the user did not ask to put in the project.`
  }
  return `${BASE}
${language}
Use Markdown. Put LaTeX code in \`\`\`latex fenced code blocks, so that the user can insert them in the document. Be concise.`
}

/**
 * @param {Object} params request body
 * @param {Object} limits
 * @param {number} limits.maxInputChars largest selection / input
 * @param {number} limits.maxContextChars largest document context
 * @param {number} [limits.maxConversationChars] longest chat conversation
 * @param {number} [limits.maxDocumentChars] longest open document in chat
 * @param {Object} [options]
 * @param {boolean} [options.tools] let the model call tools in chat
 * @returns {{kind: 'edit'|'answer', messages: Array<Object>, tools?: Array<Object>}}
 */
export function buildPrompt(params, limits, { tools = false } = {}) {
  const { maxInputChars, maxContextChars } = limits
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
      const maxConversationChars =
        limits.maxConversationChars ?? maxInputChars * 2
      const maxDocumentChars = limits.maxDocumentChars ?? maxContextChars
      const history = _history(params.messages, {
        tools,
        maxChars: maxConversationChars,
      })
      const selection = _text(params.text, 'text', {
        required: false,
        max: maxInputChars,
      })
      const file = _text(params.file, 'file', { required: false, max: 500 })
      // the whole open document, when it is not too long
      const document = _context(
        _text(params.before, 'before', { required: false }),
        _text(params.after, 'after', { required: false }),
        maxDocumentChars
      )
      const complete =
        document.before.length === (params.before || '').length &&
        document.after.length === (params.after || '').length
      let system = _answerSystem(params.uiLanguage, { tools })
      if (tools) {
        system += `\n\n${AGENT_INSTRUCTIONS}`
      }
      if (file) {
        system += `\n\nThe user has the file ${file} open in the editor.`
      }
      if (document.before || document.after) {
        system += complete
          ? ` This is its whole content, with the position of the cursor marked with <<<CURSOR>>> (the marker is not part of the file):`
          : ` This is its content around the cursor, marked with <<<CURSOR>>> (the marker is not part of the file; the file is longer${tools ? ': read it with read_file to see the rest' : ''}):`
        system += `\n<document>\n${document.before}<<<CURSOR>>>${document.after}\n</document>`
      }
      if (selection) {
        system += `\n\nThe user has selected this text in the editor:\n<selection>\n${selection}\n</selection>`
      }
      return {
        kind: 'answer',
        messages: [
          { role: 'system', content: system },
          ...history,
          // small models forget to use their tools when the conversation
          // grows: remind them at the end
          ...(tools ? [{ role: 'system', content: TOOLS_REMINDER }] : []),
        ],
        tools: tools ? TOOLS : undefined,
      }
    }

    default:
      throw new AiAssistError('invalid_request', 'unknown action')
  }
}

const MAX_MESSAGES = 200

/**
 * Validates the chat conversation sent by the browser, and converts it to
 * Ollama messages. Without tools, the tool calls and results are left out.
 */
function _history(messages, { tools, maxChars }) {
  if (!Array.isArray(messages) || messages.length === 0) {
    throw new AiAssistError('invalid_request', 'missing messages')
  }
  if (messages.length > MAX_MESSAGES) {
    throw new AiAssistError('too_long', 'too many messages')
  }
  const invalid = i =>
    new AiAssistError('invalid_request', `invalid message ${i}`)
  let total = 0
  const history = []
  messages.forEach((m, i) => {
    if (!m || typeof m.content !== 'string') throw invalid(i)
    total += m.content.length
    switch (m.role) {
      case 'user':
        history.push({ role: 'user', content: m.content })
        break
      case 'assistant': {
        const message = { role: 'assistant', content: m.content }
        if (m.tool_calls != null) {
          if (!Array.isArray(m.tool_calls) || m.tool_calls.length > 20) {
            throw invalid(i)
          }
          const calls = m.tool_calls.map(call => {
            if (
              !call ||
              !TOOL_NAMES.includes(call.name) ||
              !call.arguments ||
              typeof call.arguments !== 'object'
            ) {
              throw invalid(i)
            }
            total += JSON.stringify(call.arguments).length
            return {
              function: { name: call.name, arguments: call.arguments },
            }
          })
          if (tools) message.tool_calls = calls
        }
        if (message.content || message.tool_calls) history.push(message)
        break
      }
      case 'tool':
        if (!TOOL_NAMES.includes(m.tool_name)) throw invalid(i)
        if (tools) {
          history.push({
            role: 'tool',
            tool_name: m.tool_name,
            content: m.content,
          })
        }
        break
      default:
        throw invalid(i)
    }
  })
  if (total > maxChars) {
    throw new AiAssistError('too_long', 'conversation is too long')
  }
  const last = history.at(-1)
  if (!last || (last.role !== 'user' && last.role !== 'tool')) {
    throw new AiAssistError('invalid_request', 'nothing to answer')
  }
  return history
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
