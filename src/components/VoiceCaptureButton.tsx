import React, { useEffect, useRef, useState } from 'react';
import { Mic, MicOff } from 'lucide-react';
import { useLanguage } from '../i18n/translations';
import { BearAvatar } from './BearMascot';

interface SpeechRecognitionEventLike {
  resultIndex: number;
  results: {
    length: number;
    [index: number]: {
      isFinal: boolean;
      [altIndex: number]: { transcript: string };
    };
  };
}

interface SpeechRecognitionLike {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null;
  onerror: ((event: { error?: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
}

type SpeechRecognitionCtor = new () => SpeechRecognitionLike;

const VOICE_CONSENT_KEY = 'beruang:voice-consent-v1';

export function getSpeechRecognitionCtor(): SpeechRecognitionCtor | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as {
    SpeechRecognition?: SpeechRecognitionCtor;
    webkitSpeechRecognition?: SpeechRecognitionCtor;
  };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

interface VoiceCaptureButtonProps {
  onTranscript: (text: string) => void;
  compact?: boolean;
}

/**
 * Browser-native voice-to-text button (zero AI cost, no audio stored).
 * - Automatically hidden where the browser lacks SpeechRecognition.
 * - Supports both hold-to-talk and tap-to-start / tap-to-stop.
 * - Shows a one-time privacy notice before first use.
 * - Supports Indonesian (id-ID) and English (en-US).
 */
export const VoiceCaptureButton: React.FC<VoiceCaptureButtonProps> = ({
  onTranscript,
  compact = false,
}) => {
  const [appLang] = useLanguage();
  const [speechLang, setSpeechLang] = useState<'id-ID' | 'en-US'>(() =>
    appLang === 'id' ? 'id-ID' : 'en-US'
  );
  const [listening, setListening] = useState(false);
  const [interim, setInterim] = useState('');
  const [showConsent, setShowConsent] = useState(false);
  const [errorHint, setErrorHint] = useState('');

  const recRef = useRef<SpeechRecognitionLike | null>(null);
  const holdStartedAt = useRef<number>(0);
  const wasListeningOnDown = useRef<boolean>(false);
  const onTranscriptRef = useRef(onTranscript);
  onTranscriptRef.current = onTranscript;

  const ctor = getSpeechRecognitionCtor();

  useEffect(() => {
    setSpeechLang(appLang === 'id' ? 'id-ID' : 'en-US');
  }, [appLang]);

  useEffect(() => {
    return () => {
      try {
        recRef.current?.abort();
      } catch {
        // ignore
      }
    };
  }, []);

  if (!ctor) return null;

  const hasConsent = (): boolean => {
    try {
      return localStorage.getItem(VOICE_CONSENT_KEY) === 'yes';
    } catch {
      return false;
    }
  };

  const stopListening = () => {
    try {
      recRef.current?.stop();
    } catch {
      // ignore
    }
    setListening(false);
    setInterim('');
  };

  const startListening = () => {
    if (!hasConsent()) {
      setShowConsent(true);
      return;
    }
    setErrorHint('');
    try {
      const rec = new ctor();
      rec.continuous = true;
      rec.interimResults = true;
      rec.lang = speechLang;

      rec.onresult = (event) => {
        let finalChunk = '';
        let interimChunk = '';
        for (let i = event.resultIndex; i < event.results.length; i++) {
          const res = event.results[i];
          const text = res[0]?.transcript ?? '';
          if (res.isFinal) finalChunk += text;
          else interimChunk += text;
        }
        setInterim(interimChunk.trim());
        if (finalChunk.trim()) {
          onTranscriptRef.current(finalChunk.trim());
        }
      };

      rec.onerror = (ev) => {
        if (ev.error === 'not-allowed') {
          setErrorHint(appLang === 'id' ? 'Izin mikrofon ditolak browser.' : 'Microphone permission was blocked.');
        }
        setListening(false);
        setInterim('');
      };

      rec.onend = () => {
        setListening(false);
        setInterim('');
      };

      recRef.current = rec;
      rec.start();
      setListening(true);
    } catch {
      setListening(false);
    }
  };

  const handleAcceptConsent = () => {
    try {
      localStorage.setItem(VOICE_CONSENT_KEY, 'yes');
    } catch {
      // ignore
    }
    setShowConsent(false);
    startListening();
  };

  return (
    <div className="voice-capture-wrap">
      <button
        type="button"
        className={`voice-bear-btn ${listening ? 'is-listening' : ''} ${compact ? 'is-compact' : ''}`}
        aria-pressed={listening}
        aria-label={
          listening
            ? appLang === 'id' ? 'Berhenti mendengarkan' : 'Stop listening'
            : appLang === 'id' ? 'Bicara untuk menulis' : 'Talk instead of type'
        }
        title={appLang === 'id' ? 'Tahan atau ketuk untuk bicara' : 'Hold or tap to talk'}
        onPointerDown={(e) => {
          if (e.button !== 0) return;
          holdStartedAt.current = Date.now();
          wasListeningOnDown.current = listening;
          if (!listening) startListening();
        }}
        onPointerUp={() => {
          const heldMs = Date.now() - holdStartedAt.current;
          if (wasListeningOnDown.current) {
            stopListening();
          } else if (listening && heldMs > 450) {
            stopListening();
          }
        }}
        onClick={(e) => {
          if (e.detail === 0) {
            if (listening) stopListening();
            else startListening();
          }
        }}
      >
        {!compact && <BearAvatar mood={listening ? 'happy' : 'curious'} size={24} />}
        {listening ? <MicOff size={15} /> : <Mic size={15} />}
        {!compact && (
          <span>
            {listening
              ? appLang === 'id' ? 'Dengarkan… (ketuk stop)' : 'Listening… (tap stop)'
              : appLang === 'id' ? 'Bicara' : 'Talk'}
          </span>
        )}
      </button>

      {listening && (
        <div className="voice-live-bar">
          <button
            type="button"
            className="voice-lang-chip"
            onClick={() => {
              const next = speechLang === 'id-ID' ? 'en-US' : 'id-ID';
              setSpeechLang(next);
              stopListening();
            }}
            title={appLang === 'id' ? 'Ganti bahasa suara' : 'Switch voice language'}
          >
            {speechLang === 'id-ID' ? 'ID' : 'EN'}
          </button>
          <button type="button" className="btn btn--ghost btn--sm" onClick={stopListening}>
            {appLang === 'id' ? 'Berhenti' : 'Stop'}
          </button>
          {interim && <span className="voice-interim">“{interim}”</span>}
        </div>
      )}

      {errorHint && <span className="voice-error-hint">{errorHint}</span>}

      {showConsent && (
        <div className="voice-consent-box" role="dialog" aria-label={appLang === 'id' ? 'Info perekaman suara' : 'Voice disclosure'}>
          <p>
            {appLang === 'id'
              ? 'Browser-mu bisa mengirim suaramu ke layanan pengenal suara bawaannya untuk diubah jadi teks. beRuang tidak menyimpan rekaman suara.'
              : 'Your browser may send your voice to its built-in speech service to turn it into text. beRuang never keeps recordings.'}
          </p>
          <div className="voice-consent-box__actions">
            <button type="button" className="btn btn--ghost btn--sm" onClick={() => setShowConsent(false)}>
              {appLang === 'id' ? 'Batal' : 'Cancel'}
            </button>
            <button type="button" className="btn btn--primary btn--sm" onClick={handleAcceptConsent}>
              {appLang === 'id' ? 'Oke, mulai bicara' : 'Got it, start talking'}
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
