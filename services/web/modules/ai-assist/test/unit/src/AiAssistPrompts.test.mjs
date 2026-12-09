import { describe, expect, it } from 'vitest'
import { buildPrompt, languageName } from '../../../app/src/AiAssistPrompts.mjs'
import { AiAssistError } from '../../../app/src/AiAssistErrors.mjs'

const LIMITS = { maxInputChars: 100, maxContextChars: 20 }

function error(fn) {
  try {
    fn()
  } catch (err) {
    expect(err).to.be.instanceOf(AiAssistError)
    return err.code
  }
  throw new Error('expected an error')
}

describe('AiAssistPrompts', function () {
  it('builds an edit prompt for the selected text', function () {
    const prompt = buildPrompt(
      {
        action: 'proofread',
        text: 'Teh text',
        before: 'x'.repeat(50) + 'BEFORE',
        after: 'AFTER' + 'y'.repeat(50),
      },
      LIMITS
    )
    expect(prompt.kind).to.equal('edit')
    expect(prompt.messages).to.have.length(2)
    expect(prompt.messages[0].role).to.equal('system')
    const user = prompt.messages[1].content
    expect(user).to.contain('<text>\nTeh text\n</text>')
    expect(user).to.contain('spelling')
    // the context is cut around the selection
    expect(user).to.contain('xxxxBEFORE\n</before>')
    expect(user).to.contain('<after>\nAFTERyyyyy\n')
    expect(user).not.to.contain('x'.repeat(11))
  })

  it('translates to the requested language', function () {
    const prompt = buildPrompt(
      { action: 'translate', text: 'Hola', language: 'en' },
      LIMITS
    )
    expect(prompt.messages[1].content).to.contain(
      'Translate the text to English'
    )
  })

  it('answers explanations in the language of the user', function () {
    const prompt = buildPrompt(
      { action: 'explain', text: '\\frac{a}{b}', uiLanguage: 'es' },
      LIMITS
    )
    expect(prompt.kind).to.equal('answer')
    expect(prompt.messages[0].content).to.contain('Answer in Spanish')
  })

  it('numbers the lines around a compile error', function () {
    const prompt = buildPrompt(
      {
        action: 'fix_error',
        log: 'Undefined control sequence',
        text: 'a\n\\foo\nc',
        firstLine: 9,
        file: 'main.tex',
      },
      LIMITS
    )
    const user = prompt.messages[1].content
    expect(user).to.contain('Undefined control sequence')
    expect(user).to.contain('   9| a\n  10| \\foo\n  11| c')
  })

  it('keeps the conversation and the document context in chat', function () {
    const prompt = buildPrompt(
      {
        action: 'chat',
        messages: [
          { role: 'user', content: 'hi' },
          { role: 'assistant', content: 'hello' },
          { role: 'user', content: 'what is this?' },
        ],
        before: 'one',
        after: 'two',
        text: 'sel',
      },
      LIMITS
    )
    expect(prompt.messages.map(m => m.role)).to.deep.equal([
      'system',
      'user',
      'assistant',
      'user',
    ])
    expect(prompt.messages[0].content).to.contain('one<<<CURSOR>>>two')
    expect(prompt.messages[0].content).to.contain('<selection>\nsel\n')
  })

  it('sends the whole open document in chat when it fits', function () {
    const limits = { ...LIMITS, maxDocumentChars: 1000 }
    const whole = buildPrompt(
      {
        action: 'chat',
        messages: [{ role: 'user', content: 'hi' }],
        before: 'a'.repeat(300),
        after: 'b'.repeat(300),
        file: 'main.tex',
      },
      limits
    ).messages[0].content
    expect(whole).to.contain('This is its whole content')
    expect(whole).to.contain('a'.repeat(300) + '<<<CURSOR>>>' + 'b'.repeat(300))

    const part = buildPrompt(
      {
        action: 'chat',
        messages: [{ role: 'user', content: 'hi' }],
        before: 'a'.repeat(800),
        after: 'b'.repeat(800),
      },
      limits,
      { tools: true }
    ).messages[0].content
    expect(part).to.contain('the file is longer: read it with read_file')
  })

  it('offers tools and keeps tool calls and results in chat', function () {
    const messages = [
      { role: 'user', content: 'fix it' },
      {
        role: 'assistant',
        content: '',
        tool_calls: [{ name: 'read_file', arguments: { path: 'a.tex' } }],
      },
      { role: 'tool', tool_name: 'read_file', content: '1| hello' },
    ]
    const prompt = buildPrompt({ action: 'chat', messages }, LIMITS, {
      tools: true,
    })
    expect(prompt.tools.map(t => t.function.name)).to.deep.equal([
      'list_files',
      'read_file',
      'search_project',
      'edit_file',
      'create_file',
    ])
    expect(prompt.messages[0].content).to.contain('edit_file')
    expect(prompt.messages.at(-1).role).to.equal('system')
    expect(prompt.messages.at(-1).content).to.contain('Remember')
    expect(prompt.messages.slice(1, -1)).to.deep.equal([
      { role: 'user', content: 'fix it' },
      {
        role: 'assistant',
        content: '',
        tool_calls: [
          { function: { name: 'read_file', arguments: { path: 'a.tex' } } },
        ],
      },
      { role: 'tool', tool_name: 'read_file', content: '1| hello' },
    ])

    // without tools, they are left out
    const plain = buildPrompt(
      {
        action: 'chat',
        messages: [...messages, { role: 'user', content: 'and now?' }],
      },
      LIMITS
    )
    expect(plain.tools).to.equal(undefined)
    expect(plain.messages.slice(1).map(m => m.role)).to.deep.equal([
      'user',
      'user',
    ])
  })

  it('rejects unknown tools in the conversation', function () {
    expect(
      error(() =>
        buildPrompt(
          {
            action: 'chat',
            messages: [
              { role: 'user', content: 'x' },
              {
                role: 'assistant',
                content: '',
                tool_calls: [{ name: 'rm_rf', arguments: {} }],
              },
              { role: 'tool', tool_name: 'rm_rf', content: 'x' },
            ],
          },
          LIMITS,
          { tools: true }
        )
      )
    ).to.equal('invalid_request')
  })

  it('rejects invalid requests', function () {
    expect(error(() => buildPrompt({ action: 'nope' }, LIMITS))).to.equal(
      'invalid_request'
    )
    expect(error(() => buildPrompt({ action: 'improve' }, LIMITS))).to.equal(
      'invalid_request'
    )
    expect(
      error(() => buildPrompt({ action: 'improve', text: 42 }, LIMITS))
    ).to.equal('invalid_request')
    expect(
      error(() =>
        buildPrompt({ action: 'improve', text: 'x'.repeat(101) }, LIMITS)
      )
    ).to.equal('too_long')
    expect(
      error(() =>
        buildPrompt(
          { action: 'chat', messages: [{ role: 'system', content: 'x' }] },
          LIMITS
        )
      )
    ).to.equal('invalid_request')
    expect(
      error(() =>
        buildPrompt(
          { action: 'chat', messages: [{ role: 'assistant', content: 'x' }] },
          LIMITS
        )
      )
    ).to.equal('invalid_request')
    expect(error(() => buildPrompt({ action: 'complete' }, LIMITS))).to.equal(
      'invalid_request'
    )
  })

  it('names languages', function () {
    expect(languageName('es')).to.equal('Spanish')
    expect(languageName('pt-BR')).to.equal('Portuguese')
    expect(languageName(undefined)).to.equal('English')
  })
})
