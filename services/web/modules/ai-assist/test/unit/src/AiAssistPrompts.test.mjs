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
