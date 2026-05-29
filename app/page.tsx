"use client"

import { useMemo, useRef, useState } from "react"

type Message = {
  id: string
  role: "user" | "assistant"
  text: string
  subject?: string
  concept?: string
  saved?: boolean
}

type DetectResult = {
  subject: string
  concept: string
}

type SavePayload = {
  subject: string
  concept: string
  masteryLevel: string
  overviewGist: string
  deepDiveGist: string[]
  strongAreas: string[]
  weakAreas: string[]
  nextSteps: string[]
  notes: string
}

const initialMessages: Message[] = [
  {
    id: "welcome",
    role: "assistant",
    text: "Welcome! Send a message to detect a concept, get targeted help, and optionally save your progress.",
  },
]

function extractSavePayload(text: string, subject: string, concept: string): SavePayload {
  const lower = text.toLowerCase()
  const masteryLevel = [
    { label: "Strong", match: "strong" },
    { label: "Proficient", match: "proficient" },
    { label: "Developing", match: "developing" },
    { label: "Introduced", match: "introduced" },
  ].find((item) => lower.includes(item.match))?.label ?? "Introduced"

  const sentences = text
    .replace(/\n+/g, " ")
    .split(/(?<=[.!?])\s+/)
    .filter(Boolean)

  const overviewGist = sentences.slice(0, 1).join(" ").trim()
  const deepDiveGist = sentences.slice(1, 4).map((s) => s.trim()).filter(Boolean)

  const listFromLabel = (label: string) => {
    const regex = new RegExp(`${label}[:\s]*([\s\S]*?)(?:\\n\\n|$)`, "i")
    const match = text.match(regex)
    if (!match?.[1]) return []
    return match[1]
      .split(/[,;\n]/)
      .map((item) => item.trim())
      .filter(Boolean)
  }

  const strongAreas = listFromLabel("strong areas")
  const weakAreas = listFromLabel("weak areas")
  const nextSteps = listFromLabel("next steps")

  return {
    subject,
    concept,
    masteryLevel,
    overviewGist: overviewGist || text.slice(0, 120).trim(),
    deepDiveGist: deepDiveGist.length ? deepDiveGist : [text.slice(0, 120).trim()],
    strongAreas,
    weakAreas,
    nextSteps,
    notes: text.trim(),
  }
}

export default function Home() {
  const [messages, setMessages] = useState<Message[]>(initialMessages)
  const [draft, setDraft] = useState("")
  const [isSending, setIsSending] = useState(false)
  const [lastDetected, setLastDetected] = useState<DetectResult>({ subject: "", concept: "" })
  const [saveStatus, setSaveStatus] = useState<string>("")
  const messagesEndRef = useRef<HTMLDivElement | null>(null)

  const canSave = useMemo(() => {
    const lastAssistant = [...messages].reverse().find((msg) => msg.role === "assistant")
    return !!lastAssistant && lastAssistant.subject && lastAssistant.concept && !lastAssistant.saved
  }, [messages])

  const scrollToBottom = () => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth" })
  }

  const appendMessage = (message: Message) => {
    setMessages((current) => [...current, message])
  }

  const updateAssistantText = (id: string, text: string) => {
    setMessages((current) =>
      current.map((message) => (message.id === id ? { ...message, text } : message))
    )
  }

  const markAssistantSaved = (id: string) => {
    setMessages((current) =>
      current.map((message) => (message.id === id ? { ...message, saved: true } : message))
    )
  }

  const handleSend = async () => {
    if (!draft.trim() || isSending) return

    const userText = draft.trim()
    setDraft("")
    setIsSending(true)
    setSaveStatus("")

    appendMessage({ id: crypto.randomUUID(), role: "user", text: userText })

    let subject = ""
    let concept = ""

    try {
      const detectRes = await fetch("/api/detect-concept", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ userMessage: userText }),
      })

      if (detectRes.ok) {
        const data: DetectResult = await detectRes.json()
        subject = data.subject || ""
        concept = data.concept || ""
        setLastDetected({ subject, concept })
      }
    } catch (error) {
      console.error("Detect concept failed", error)
    }

    const assistantId = crypto.randomUUID()
    appendMessage({ id: assistantId, role: "assistant", text: "", subject, concept })

    try {
      const chatRes = await fetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ userMessage: userText, subject, concept }),
      })

      if (!chatRes.ok || !chatRes.body) {
        const errorText = await chatRes.text()
        updateAssistantText(assistantId, `Error: ${errorText}`)
        setIsSending(false)
        return
      }

      const reader = chatRes.body.getReader()
      const decoder = new TextDecoder()
      let assistantText = ""

      while (true) {
        const { done, value } = await reader.read()
        if (done) break
        assistantText += decoder.decode(value, { stream: true })
        updateAssistantText(assistantId, assistantText)
        scrollToBottom()
      }

      const finalText = assistantText.trim()
      updateAssistantText(assistantId, finalText)
      if (subject && concept) {
        setLastDetected({ subject, concept })
      }
    } catch (error) {
      console.error("Chat request failed", error)
      updateAssistantText(assistantId, "Error generating assistant response.")
    } finally {
      setIsSending(false)
    }

    scrollToBottom()
  }

  const handleSaveProgress = async () => {
    const lastAssistant = [...messages].reverse().find((msg) => msg.role === "assistant" && msg.subject && msg.concept && !msg.saved)
    if (!lastAssistant || !lastAssistant.subject || !lastAssistant.concept) return

    setSaveStatus("Saving...")
    const payload = extractSavePayload(lastAssistant.text, lastAssistant.subject, lastAssistant.concept)

    try {
      const saveRes = await fetch("/api/save-concept", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      })

      if (saveRes.ok) {
        markAssistantSaved(lastAssistant.id)
        setSaveStatus("Saved successfully.")
      } else {
        const details = await saveRes.text()
        setSaveStatus("Save failed.")
        console.error("Save progress failed", details)
      }
    } catch (error) {
      console.error("Save progress error", error)
      setSaveStatus("Save failed.")
    }
  }

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100">
      <main className="mx-auto flex h-screen max-w-5xl flex-col px-4 py-6 sm:px-6">
        <div className="mb-6 flex items-center justify-between rounded-3xl border border-white/10 bg-slate-900/80 p-6 shadow-2xl shadow-black/20 backdrop-blur">
          <div>
            <p className="text-sm uppercase tracking-[0.3em] text-slate-400">Study Agent</p>
            <h1 className="mt-3 text-3xl font-semibold text-white">Concept chat</h1>
            <p className="mt-2 max-w-2xl text-sm leading-6 text-slate-400">
              Ask a question, detect the concept, get a tailored response, and save progress when ready.
            </p>
          </div>
        </div>

        <section className="mb-4 flex-1 overflow-hidden rounded-3xl border border-white/10 bg-slate-950/95 shadow-inner shadow-black/20">
          <div className="h-full overflow-y-auto px-4 py-5 sm:px-6" style={{ minHeight: 0 }}>
            {messages.map((message) => (
              <div key={message.id} className="mb-4 flex items-end gap-3">
                {message.role === "assistant" && (
                  <div className="min-w-0 flex-1 rounded-3xl border border-slate-800/80 bg-slate-900/90 p-4 text-slate-200 shadow-sm shadow-black/10">
                    <div className="text-sm font-medium text-slate-100">Assistant</div>
                    <p className="mt-2 whitespace-pre-wrap text-sm leading-7">{message.text || "…"}</p>
                    {message.subject && message.concept && (
                      <div className="mt-3 flex flex-wrap gap-2 text-xs text-slate-400">
                        <span className="rounded-full bg-slate-800/80 px-3 py-1">Subject: {message.subject}</span>
                        <span className="rounded-full bg-slate-800/80 px-3 py-1">Concept: {message.concept}</span>
                      </div>
                    )}
                    {message.saved && (
                      <div className="mt-3 text-xs text-emerald-300">Progress saved.</div>
                    )}
                  </div>
                )}

                {message.role === "user" && (
                  <div className="ml-auto max-w-[80%] rounded-3xl bg-slate-900 px-5 py-3 text-sm leading-7 text-slate-100 shadow-sm shadow-black/20">
                    {message.text}
                  </div>
                )}
              </div>
            ))}
            <div ref={messagesEndRef} />
          </div>
        </section>

        <footer className="rounded-3xl border border-white/10 bg-slate-900/90 p-4 shadow-2xl shadow-black/20">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
            <label className="sr-only" htmlFor="chat-input">
              Type your message
            </label>
            <input
              id="chat-input"
              value={draft}
              onChange={(event) => setDraft(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter" && !event.shiftKey) {
                  event.preventDefault()
                  handleSend()
                }
              }}
              placeholder="Ask a study question or describe what you want to learn…"
              className="min-h-[56px] flex-1 rounded-3xl border border-slate-800 bg-slate-950/90 px-4 py-3 text-sm text-slate-100 outline-none transition focus:border-sky-500 focus:ring-2 focus:ring-sky-500/20"
            />
            <button
              type="button"
              onClick={handleSend}
              disabled={isSending || !draft.trim()}
              className="inline-flex h-14 items-center justify-center rounded-3xl bg-sky-500 px-6 text-sm font-semibold text-slate-950 transition hover:bg-sky-400 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {isSending ? "Sending…" : "Send"}
            </button>
          </div>
          {lastDetected.subject && lastDetected.concept && (
            <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-3xl border border-slate-800/80 bg-slate-950/90 px-4 py-3 text-sm text-slate-300">
              <span>Detected: {lastDetected.subject} / {lastDetected.concept}</span>
              <button
                type="button"
                onClick={handleSaveProgress}
                disabled={!canSave}
                className="rounded-full bg-slate-800 px-4 py-2 text-slate-100 transition hover:bg-slate-700 disabled:cursor-not-allowed disabled:opacity-50"
              >
                Save progress
              </button>
            </div>
          )}
          {saveStatus && <p className="mt-3 text-sm text-slate-400">{saveStatus}</p>}
        </footer>
      </main>
    </div>
  )
}
