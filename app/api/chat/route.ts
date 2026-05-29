import { NextResponse } from 'next/server'
import { createClient as createSupabaseClient } from '../../../lib/supabase'

type RequestBody = {
  userMessage: string
  subject?: string
  concept?: string
}

const ANTHROPIC_API_URL = 'https://api.anthropic.com/v1/messages'
const ANTHROPIC_MODEL = process.env.ANTHROPIC_MODEL || ''

async function probeAvailableModel(apiKey: string) {
  try {
    const res = await fetch('https://api.anthropic.com/v1/models', {
      headers: { 'x-api-key': apiKey, 'anthropic-version': '2023-06-01' }
    })
    if (!res.ok) return ''
    const data = await res.json()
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

function buildSystemPrompt(foundRow: any | null) {
  if (!foundRow) {
    return `Mode A: You are teaching a beginner. Use an analogy-first approach, then define all relevant terms clearly and simply. Be encouraging and avoid jargon.`
  }

  const mastery = (foundRow.mastery_level || '').toString()
  const weak = Array.isArray(foundRow.weak_areas) ? foundRow.weak_areas.join(', ') : foundRow.weak_areas || ''
  const strong = Array.isArray(foundRow.strong_areas) ? foundRow.strong_areas.join(', ') : foundRow.strong_areas || ''

  const contextLines = []
  if (weak) contextLines.push(`Known weak areas: ${weak}.`)
  if (strong) contextLines.push(`Known strong areas: ${strong}.`)

  if (mastery === 'Introduced' || mastery === 'Developing') {
    return `Mode B: Intermediate teacher. Reference the learner's prior knowledge and known weak areas. Use a moderate pace and explicit scaffolding. ${contextLines.join(' ')}.`
  }

  if (mastery === 'Proficient' || mastery === 'Strong') {
    return `Mode C: Advanced instructor. Assume the learner grasps basics; focus on technical nuance, edge cases, and deeper insights. ${contextLines.join(' ')}.`
  }

  // Fallback to Mode A
  return `Mode A: You are teaching a beginner. Use an analogy-first approach, then define all relevant terms clearly and simply. ${contextLines.join(' ')}.`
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
    const { userMessage, subject = '', concept = '' } = body

    if (!userMessage || typeof userMessage !== 'string') {
      return NextResponse.json({ error: 'userMessage is required' }, { status: 400 })
    }

    let foundRow: any = null

    if (subject && concept) {
      const supabase = createSupabaseClient()
      const { data, error } = await supabase
        .from('concepts')
        .select('mastery_level,weak_areas,strong_areas')
        .eq('subject', subject)
        .eq('concept', concept)
        .maybeSingle()

      if (error) {
        console.error('Supabase error:', error)
      } else if (data) {
        foundRow = data
      }
    }

    const systemPrompt = buildSystemPrompt(foundRow)


    let modelToUse = ANTHROPIC_MODEL
    if (!modelToUse) modelToUse = await probeAvailableModel(apiKey) || 'claude-sonnet-4-6'

    const anthropicPayload = {
      model: modelToUse,
      messages: [
        {
          role: 'user',
          content: [{ type: 'text', text: `${systemPrompt}\n\nUser: ${userMessage}` }]
        }
      ],
      max_tokens: 1024,
      stream: true
    }

    const resp = await fetch(ANTHROPIC_API_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': apiKey,
        'anthropic-version': '2023-06-01'
      },
      body: JSON.stringify(anthropicPayload)
    })

    if (resp.status === 404) {
      const probed = await probeAvailableModel(apiKey)
      if (probed && probed !== modelToUse) {
        const retry = await fetch(ANTHROPIC_API_URL, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-api-key': apiKey, 'anthropic-version': '2023-06-01' },
          body: JSON.stringify({ model: probed, messages: anthropicPayload.messages, max_tokens: 1024, stream: true })
        })
        if (retry.ok && retry.body) {
          return new NextResponse(retry.body, {
            status: 200,
            headers: { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache, no-transform' }
          })
        }
      }
      const text = await resp.text()
      console.error('Anthropic error:', resp.status, text)
      return NextResponse.json({ error: 'Anthropic request failed', details: text }, { status: 502 })
    }

    if (!resp.ok || !resp.body) {
      const text = await resp.text()
      console.error('Anthropic error:', resp.status, text)
      return NextResponse.json({ error: 'Anthropic request failed', details: text }, { status: 502 })
    }

    // Stream the response body back to the client
    const stream = resp.body

    return new NextResponse(stream, {
      status: 200,
      headers: {
        'Content-Type': 'text/event-stream',
        'Cache-Control': 'no-cache, no-transform'
      }
    })
  } catch (err) {
    console.error(err)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
