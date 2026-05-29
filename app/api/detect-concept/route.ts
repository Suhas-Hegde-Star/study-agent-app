import { NextResponse } from 'next/server'

const ANTHROPIC_API_URL = 'https://api.anthropic.com/v1/messages'
const ANTHROPIC_MODEL = process.env.ANTHROPIC_MODEL || ''

async function probeAvailableModel(apiKey: string) {
  try {
    const res = await fetch('https://api.anthropic.com/v1/models', {
      headers: { 'x-api-key': apiKey, 'anthropic-version': '2023-06-01' }
    })
    if (!res.ok) return ''
    const data = await res.json()
    // Try common shapes: array of models or { models: [...] } or { data: [...] }
    const list = Array.isArray(data)
      ? data
      : Array.isArray(data.models)
      ? data.models
      : Array.isArray(data.data)
      ? data.data
      : []
    for (const m of list) {
      const id = (m?.id || m?.name || m)?.toString?.() || ''
      if (/claude/i.test(id)) return id
    }
    return list[0]?.id || ''
  } catch (e) {
    return ''
  }
}

type RequestBody = {
  userMessage: string
}

export async function POST(req: Request) {
  try {
    const apiKey = process.env.ANTHROPIC_API_KEY || ''
    if (!apiKey) {
      const msg = 'Missing Anthropic API key. Set ANTHROPIC_API_KEY in .env or .env.local'
      console.error(msg)
      return NextResponse.json({ error: 'Missing Anthropic API key', details: msg }, { status: 500 })
    }
    const body: RequestBody = await req.json()
    const { userMessage } = body

    if (!userMessage || typeof userMessage !== 'string') {
      return NextResponse.json({ error: 'userMessage is required' }, { status: 400 })
    }

    const prompt = `Extract the subject and concept from the following message. Return only valid JSON with exactly two fields: subject and concept. If the message is not about studying a concept, return subject: "" and concept: "".

Message: "${userMessage.replace(/"/g, '\\"')}"`

    // Choose model: prefer env var, otherwise probe account for available models
    let modelToUse = ANTHROPIC_MODEL
    if (!modelToUse) modelToUse = await probeAvailableModel(apiKey) || 'claude-sonnet-4-6'

    const response = await fetch(ANTHROPIC_API_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': apiKey,
        'anthropic-version': '2023-06-01'
      },
      body: JSON.stringify({
        model: modelToUse,
        messages: [
          {
            role: 'user',
            content: [{ type: 'text', text: prompt }]
          }
        ],
        temperature: 0,
        max_tokens: 1280
      })
    })

    // If model not found, try probing available models and retry once
    if (response.status === 404) {
      const probed = await probeAvailableModel(apiKey)
      if (probed && probed !== modelToUse) {
          const retryResp = await fetch(ANTHROPIC_API_URL, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-api-key': apiKey, 'anthropic-version': '2023-06-01' },
          body: JSON.stringify({
            model: probed,
            messages: [
              {
                role: 'user',
                content: [{ type: 'text', text: prompt }]
              }
            ],
            temperature: 0,
            max_tokens: 1280
          })
        })
        if (retryResp.ok) {
          const responseData = await retryResp.json()
          const rawText = responseData.content?.[0]?.text ?? ''
          // rest of parsing follows
          let parsed = { subject: '', concept: '' }

          if (typeof rawText === 'string') {
            const trimmed = rawText.trim()
            try {
              parsed = JSON.parse(trimmed)
            } catch (parseError) {
              const match = trimmed.match(/\{[\s\S]*\}/)
              if (match) {
                try {
                  parsed = JSON.parse(match[0])
                } catch (_err) {
                  console.error('Unable to parse Anthropic detect-concept JSON:', _err)
                }
              }
            }
          }

          if (typeof parsed.subject !== 'string' || typeof parsed.concept !== 'string') {
            parsed = { subject: '', concept: '' }
          }

          return NextResponse.json(parsed)
        }
      }
      const errorText = await response.text()
      console.error('Anthropic detect-concept error:', response.status, errorText)
      return NextResponse.json({ error: 'Anthropic request failed', details: errorText }, { status: 502 })
    }

    if (!response.ok) {
      const errorText = await response.text()
      console.error('Anthropic detect-concept error:', response.status, errorText)
      return NextResponse.json({ error: 'Anthropic request failed', details: errorText }, { status: 502 })
    }

    const responseData = await response.json()
    const rawText = responseData.content?.[0]?.text ?? ''
    let parsed = { subject: '', concept: '' }

    if (typeof rawText === 'string') {
      const trimmed = rawText.trim()
      try {
        parsed = JSON.parse(trimmed)
      } catch (parseError) {
        // Try to extract JSON object from text
        const match = trimmed.match(/\{[\s\S]*\}/)
        if (match) {
          try {
            parsed = JSON.parse(match[0])
          } catch (_err) {
            console.error('Unable to parse Anthropic detect-concept JSON:', _err)
          }
        }
      }
    }

    if (typeof parsed.subject !== 'string' || typeof parsed.concept !== 'string') {
      parsed = { subject: '', concept: '' }
    }

    return NextResponse.json(parsed)
  } catch (error) {
    console.error(error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
