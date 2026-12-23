// Voice (PLAN.md 16.4): Web Speech API in, speechSynthesis out. Recognition exists in Chrome and Edge
// only, so the mic is hidden elsewhere; audio goes to the browser maker's speech service, not to us.
import { useEffect, useRef, useState } from 'react';

type Recognition = {
  lang: string;
  interimResults: boolean;
  maxAlternatives: number;
  onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onend: (() => void) | null;
  onerror: (() => void) | null;
  start(): void;
  stop(): void;
};
type RecognitionCtor = new () => Recognition;

const Ctor: RecognitionCtor | undefined =
  typeof window === 'undefined'
    ? undefined
    : ((window as unknown as Record<string, RecognitionCtor | undefined>).SpeechRecognition ??
      (window as unknown as Record<string, RecognitionCtor | undefined>).webkitSpeechRecognition);

export const canListen = !!Ctor;
export const canSpeak = typeof window !== 'undefined' && 'speechSynthesis' in window;

/** One utterance per tap; the final transcript goes to onText. */
export function useSpeechInput(lang: 'en-IN' | 'hi-IN', onText: (t: string) => void) {
  const [listening, setListening] = useState(false);
  const rec = useRef<Recognition | null>(null);
  const cb = useRef(onText);
  cb.current = onText;
  useEffect(() => () => rec.current?.stop(), []);

  const start = () => {
    if (!Ctor || listening) return;
    const r = new Ctor();
    r.lang = lang;
    r.interimResults = false;
    r.maxAlternatives = 1;
    r.onresult = (e) => {
      const t = e.results[0]?.[0]?.transcript.trim();
      if (t) cb.current(t);
    };
    r.onend = r.onerror = () => setListening(false);
    rec.current = r;
    setListening(true);
    r.start();
  };
  const stop = () => rec.current?.stop();
  return { listening, start, stop };
}

/** Speaks a short plain-text summary: markdown and reference tokens stripped, first two sentences. */
export function speak(text: string, names: Record<string, string>, lang: 'en-IN' | 'hi-IN') {
  if (!canSpeak) return;
  const plain = text
    .replace(/\[\[([A-Z]\d+)\]\]/g, (_, id: string) => names[id] ?? '')
    .replace(/[*_`#>|[\]]/g, '')
    .replace(/₹\s?([\d,]+)/g, '$1 rupees')
    .replace(/\s+/g, ' ')
    .trim();
  const short = (plain.match(/[^.!?]+[.!?]?/g) ?? [plain]).slice(0, 2).join(' ').slice(0, 280);
  if (!short) return;
  window.speechSynthesis.cancel();
  const u = new SpeechSynthesisUtterance(short);
  u.lang = lang;
  window.speechSynthesis.speak(u);
}

export const stopSpeaking = () => canSpeak && window.speechSynthesis.cancel();
