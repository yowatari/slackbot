import { LlamaChat } from '../completions'

const MODEL_ID = '@cf/qwen/qwen3.8-27b'

function fakeAi(impl: (...args: any[]) => any) {
  return { run: jest.fn(impl) } as any
}

describe('LlamaChat', () => {
  it('returns the trimmed response when AI.run resolves with { response }', async () => {
    const ai = fakeAi(async () => ({ response: '  Hello  ' }))
    const client = new LlamaChat(ai)
    expect(await client.completions('Hi')).toBe('Hello')
  })

  it('returns the trimmed response when AI.run resolves with a plain string', async () => {
    const ai = fakeAi(async () => '  plain text\n')
    const client = new LlamaChat(ai)
    expect(await client.completions('Hi')).toBe('plain text')
  })

  it('passes the model id, system prompt, and user prompt to AI.run', async () => {
    const ai = fakeAi(async () => ({ response: 'ok' }))
    const client = new LlamaChat(ai)
    await client.completions('hello there')

    expect(ai.run).toHaveBeenCalledTimes(1)
    const [model, body] = ai.run.mock.calls[0]
    expect(model).toBe(MODEL_ID)
    expect(body.messages).toEqual([
      { role: 'system', content: expect.stringContaining('チャットボット') },
      { role: 'user', content: 'hello there' },
    ])
    expect(body.max_tokens).toBeGreaterThan(256)
  })

  it('throws when the response shape is unexpected', async () => {
    const ai = fakeAi(async () => ({ foo: 'bar' }))
    const client = new LlamaChat(ai)
    await expect(client.completions('Hi')).rejects.toThrow(/Unexpected Workers AI response/)
  })

  it('propagates errors raised by AI.run', async () => {
    const ai = fakeAi(async () => {
      throw new Error('binding down')
    })
    const client = new LlamaChat(ai)
    await expect(client.completions('Hi')).rejects.toThrow('binding down')
  })

  it('disables thinking mode via chat_template_kwargs on every call', async () => {
    const ai = fakeAi(async () => ({ response: 'ok' }))
    const client = new LlamaChat(ai)
    await client.completions('hi')
    await client.chatWithTools([{ role: 'user', content: 'hi' }], [])
    for (const [, body] of ai.run.mock.calls) {
      expect(body.chat_template_kwargs).toEqual({ enable_thinking: false })
    }
  })

  it('sends tools with tool_choice auto from chatWithTools', async () => {
    const ai = fakeAi(async () => ({ response: 'ok' }))
    const client = new LlamaChat(ai)
    await client.chatWithTools([{ role: 'user', content: 'hi' }], [])
    const [, body] = ai.run.mock.calls[0]
    expect(body.tool_choice).toBe('auto')
  })

  it('system prompt does not carry the /no_think soft switch', async () => {
    const ai = fakeAi(async () => ({ response: 'ok' }))
    const client = new LlamaChat(ai)
    await client.completions('hi')
    const [, body] = ai.run.mock.calls[0]
    const system = body.messages[0].content as string
    expect(system).not.toMatch(/\/no_think/)
  })

  describe('OpenAI chat.completion response shape', () => {
    const completion = (message: Record<string, unknown>) => ({
      object: 'chat.completion',
      choices: [{ index: 0, message: { role: 'assistant', ...message }, finish_reason: 'stop' }],
    })

    it('returns the trimmed message content', async () => {
      const ai = fakeAi(async () => completion({ content: '  こんにちは  ', reasoning: 'thinking...' }))
      const client = new LlamaChat(ai)
      expect(await client.completions('hi')).toBe('こんにちは')
    })

    it('throws when message content is null and no tool was called', async () => {
      const ai = fakeAi(async () => completion({ content: null, reasoning: 'only thoughts' }))
      const client = new LlamaChat(ai)
      await expect(client.completions('hi')).rejects.toThrow(/Unexpected Workers AI response/)
    })

    it('executes tool_calls nested in choices[0].message', async () => {
      const spy = jest.fn(async () => 'picked')
      const ai = fakeAi(async () =>
        completion({
          content: null,
          tool_calls: [
            {
              id: 'call_1',
              type: 'function',
              function: { name: 'pick_one', arguments: '{"items": "\\u30ab\\u30ec\\u30fc,\\u30e9\\u30fc\\u30e1\\u30f3"}' },
            },
          ],
        }),
      )
      const client = new LlamaChat(ai)
      const out = await client.chatWithTools(
        [{ role: 'user', content: 'カレーかラーメンか選んで' }],
        [
          {
            name: 'pick_one',
            description: 'pick 1',
            parameters: {
              type: 'object' as const,
              properties: { items: { type: 'string' as const, description: 'csv' } },
              required: ['items'],
            },
            function: spy,
          },
        ],
      )
      expect(spy).toHaveBeenCalledWith({ items: 'カレー,ラーメン' })
      expect(out).toBe('picked')
    })

    it('returns message content from chatWithTools when no tool was called', async () => {
      const ai = fakeAi(async () => completion({ content: 'どうも', tool_calls: [] }))
      const client = new LlamaChat(ai)
      const out = await client.chatWithTools([{ role: 'user', content: 'hi' }], [])
      expect(out).toBe('どうも')
    })
  })

  it('system prompt mentions pick_one and warns against shuffle-style requests', async () => {
    const ai = fakeAi(async () => ({ response: 'ok' }))
    const client = new LlamaChat(ai)
    await client.completions('hi')
    const [, body] = ai.run.mock.calls[0]
    const system = body.messages[0].content as string
    expect(system).toMatch(/pick_one/)
    expect(system).toMatch(/シャッフル|順番|並び/)
    expect(system).not.toMatch(/choose_random/)
  })

  describe('chat (multi-turn)', () => {
    it('prepends the system prompt to the caller-supplied messages', async () => {
      const ai = fakeAi(async () => ({ response: 'ok' }))
      const client = new LlamaChat(ai)
      await client.chat([
        { role: 'user', content: 'first' },
        { role: 'assistant', content: 'reply' },
        { role: 'user', content: 'second' },
      ])

      const [, body] = ai.run.mock.calls[0]
      expect(body.messages).toEqual([
        { role: 'system', content: expect.stringContaining('チャットボット') },
        { role: 'user', content: 'first' },
        { role: 'assistant', content: 'reply' },
        { role: 'user', content: 'second' },
      ])
    })

    it('returns the trimmed response just like completions does', async () => {
      const ai = fakeAi(async () => ({ response: '  hi  ' }))
      const client = new LlamaChat(ai)
      const result = await client.chat([{ role: 'user', content: 'q' }])
      expect(result).toBe('hi')
    })
  })

  describe('chatWithTools text-formatted tool_call fallback', () => {
    const buildTool = (fn: (args: any) => Promise<string>) => ({
      name: 'pick_one',
      description: 'pick 1',
      parameters: {
        type: 'object' as const,
        properties: { items: { type: 'string' as const, description: 'csv' } },
        required: ['items'],
      },
      function: fn,
    })

    it('executes a tool when the model returns the tool_call JSON as response text (parameters key)', async () => {
      const spy = jest.fn(async () => 'picked')
      const ai = fakeAi(async () => ({
        response: '{"name":"pick_one","parameters":{"items":"a,b,c"}}',
      }))
      const client = new LlamaChat(ai)
      const out = await client.chatWithTools(
        [{ role: 'user', content: 'どれか選んで a,b,c' }],
        [buildTool(spy)],
      )
      expect(spy).toHaveBeenCalledWith({ items: 'a,b,c' })
      expect(out).toBe('picked')
    })

    it('also handles the OpenAI-style arguments key', async () => {
      const spy = jest.fn(async () => 'picked')
      const ai = fakeAi(async () => ({
        response: '{"name":"pick_one","arguments":{"items":"x,y"}}',
      }))
      const client = new LlamaChat(ai)
      const out = await client.chatWithTools(
        [{ role: 'user', content: 'pick one' }],
        [buildTool(spy)],
      )
      expect(spy).toHaveBeenCalledWith({ items: 'x,y' })
      expect(out).toBe('picked')
    })

    it('returns response text verbatim when it is not a tool_call JSON', async () => {
      const ai = fakeAi(async () => ({ response: 'こんにちは' }))
      const client = new LlamaChat(ai)
      const out = await client.chatWithTools(
        [{ role: 'user', content: 'hi' }],
        [buildTool(jest.fn())],
      )
      expect(out).toBe('こんにちは')
    })

    it('prefers structured tool_calls over response text', async () => {
      const spy = jest.fn(async () => 'from-structured')
      const ai = fakeAi(async () => ({
        response: '{"name":"pick_one","parameters":{"items":"junk"}}',
        tool_calls: [
          {
            id: 't1',
            type: 'function',
            function: { name: 'pick_one', arguments: JSON.stringify({ items: 'a,b' }) },
          },
        ],
      }))
      const client = new LlamaChat(ai)
      const out = await client.chatWithTools(
        [{ role: 'user', content: 'x' }],
        [buildTool(spy)],
      )
      expect(spy).toHaveBeenCalledWith({ items: 'a,b' })
      expect(out).toBe('from-structured')
    })
  })
})
