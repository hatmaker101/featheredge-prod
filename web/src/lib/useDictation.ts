import { useCallback, useEffect, useRef, useState } from 'react'

/**
 * Browser-native speech-to-text via the Web Speech API (SpeechRecognition).
 * Zero deps, on-device, no backend — but Chromium/Safari only (Firefox lacks
 * it), so callers must check `supported` and hide the control when false.
 *
 * `onFinal` is called with each finalized phrase (caller appends it wherever it
 * wants); `interim` is the live, not-yet-committed guess for display. Listening
 * auto-restarts across the pauses Chrome uses to end a segment, so a long
 * dictation stays continuous until the user stops.
 */
// The Web Speech API isn't in the standard DOM lib types; keep the surface loose.
/* eslint-disable @typescript-eslint/no-explicit-any */
type RecognitionCtor = new () => any

export interface Dictation {
  supported: boolean
  listening: boolean
  interim: string
  start: () => void
  stop: () => void
  toggle: () => void
}

export function useDictation(onFinal: (text: string) => void): Dictation {
  const Ctor: RecognitionCtor | undefined =
    (window as any).SpeechRecognition ?? (window as any).webkitSpeechRecognition
  const supported = !!Ctor

  const [listening, setListening] = useState(false)
  const [interim, setInterim] = useState('')
  const recRef = useRef<any>(null)
  const wantRef = useRef(false) // user intends to keep listening (survives auto-restart)
  const onFinalRef = useRef(onFinal)
  onFinalRef.current = onFinal

  const stop = useCallback(() => {
    wantRef.current = false
    try { recRef.current?.stop() } catch { /* already stopped */ }
    setListening(false)
    setInterim('')
  }, [])

  const start = useCallback(() => {
    if (!Ctor || wantRef.current) return
    const rec = new Ctor()
    rec.continuous = true
    rec.interimResults = true
    rec.lang = 'en-US'
    rec.onresult = (e: any) => {
      let live = ''
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const r = e.results[i]
        if (r.isFinal) { const t = String(r[0].transcript).trim(); if (t) onFinalRef.current(t) }
        else live += r[0].transcript
      }
      setInterim(live)
    }
    rec.onerror = (e: any) => {
      // Only a silence timeout ('no-speech') is worth auto-restarting through.
      // Every other error (not-allowed, audio-capture, network, aborted, …) is
      // terminal — drop the intent so onend won't spin up a re-erroring
      // recognizer in a hot loop.
      if (e?.error !== 'no-speech') { wantRef.current = false; setListening(false) }
    }
    rec.onend = () => {
      setInterim('')
      // Restart only if the user still wants to listen AND this is still the
      // active recognizer — guards a stop→start race where an old instance's
      // late onend would otherwise resurrect it (duplicate results, leaked mic).
      if (recRef.current !== rec) return
      if (wantRef.current) { try { rec.start() } catch { wantRef.current = false; setListening(false) } }
      else setListening(false)
    }
    recRef.current = rec
    wantRef.current = true
    try { rec.start(); setListening(true) } catch { wantRef.current = false; setListening(false) }
  }, [Ctor])

  const toggle = useCallback(() => { if (wantRef.current) stop(); else start() }, [start, stop])

  // Tear down on unmount so a closing window doesn't leave the mic hot.
  useEffect(() => () => { wantRef.current = false; try { recRef.current?.stop() } catch { /* noop */ } }, [])

  return { supported, listening, interim, start, stop, toggle }
}
