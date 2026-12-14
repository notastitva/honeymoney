export interface VoiceSessionCallbacks {
  onListeningChange: (listening: boolean, mode: 'speech' | 'recording' | 'transcribing' | 'idle') => void;
  onTranscript: (text: string, isFinal: boolean) => void;
  onStatus: (msg: string, isError: boolean) => void;
}

interface BrowserSpeechRecognition extends EventTarget {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives: number;
  start: () => void;
  stop: () => void;
  abort: () => void;
  onresult: ((ev: { results: ArrayLike<{ isFinal: boolean; 0: { transcript: string } }> }) => void) | null;
  onerror: ((ev: { error?: string }) => void) | null;
  onend: (() => void) | null;
}

type SpeechCtor = new () => BrowserSpeechRecognition;

function getSpeechRecognitionCtor(): SpeechCtor | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as {
    SpeechRecognition?: SpeechCtor;
    webkitSpeechRecognition?: SpeechCtor;
  };
  return w.SpeechRecognition || w.webkitSpeechRecognition || null;
}

export class HybridVoiceInput {
  private recognition: BrowserSpeechRecognition | null = null;
  private mediaRecorder: MediaRecorder | null = null;
  private mediaStream: MediaStream | null = null;
  private audioChunks: Blob[] = [];
  private recordStopTimer: ReturnType<typeof setTimeout> | null = null;
  private activeTargetId = '';
  private activeCallbacks: VoiceSessionCallbacks | null = null;

  public isActiveFor(targetId: string): boolean {
    return this.activeTargetId === targetId;
  }

  public stop(): void {
    if (this.recordStopTimer) {
      clearTimeout(this.recordStopTimer);
      this.recordStopTimer = null;
    }
    if (this.recognition) {
      try {
        this.recognition.stop();
      } catch {
        /* Ignore stop errors */
      }
      this.recognition = null;
    }
    if (this.mediaRecorder && this.mediaRecorder.state === 'recording') {
      try {
        this.mediaRecorder.stop();
      } catch {
        /* Ignore stop errors */
      }
      return;
    }
    this.releaseStream();
    if (this.activeCallbacks) {
      this.activeCallbacks.onListeningChange(false, 'idle');
    }
    this.activeTargetId = '';
    this.activeCallbacks = null;
  }

  private releaseStream(): void {
    if (this.mediaStream) {
      this.mediaStream.getTracks().forEach((t) => t.stop());
      this.mediaStream = null;
    }
  }

  public toggle(targetId: string, callbacks: VoiceSessionCallbacks): void {
    if (this.activeTargetId === targetId) {
      this.stop();
      return;
    }
    if (this.activeTargetId) {
      this.stop();
    }

    const SpeechCtor = getSpeechRecognitionCtor();
    if (SpeechCtor) {
      this.startNativeSpeech(targetId, SpeechCtor, callbacks);
    } else if (typeof navigator !== 'undefined' && navigator.mediaDevices && typeof MediaRecorder !== 'undefined') {
      void this.startAudioFallback(targetId, callbacks);
    } else {
      callbacks.onStatus('Voice dictation is not supported in this browser. Please type your note instead.', true);
    }
  }

  private startNativeSpeech(
    targetId: string,
    SpeechCtor: SpeechCtor,
    callbacks: VoiceSessionCallbacks
  ): void {
    try {
      const rec = new SpeechCtor();
      rec.lang = 'en-IN';
      rec.continuous = false;
      rec.interimResults = true;
      rec.maxAlternatives = 1;

      this.recognition = rec;
      this.activeTargetId = targetId;
      this.activeCallbacks = callbacks;
      callbacks.onListeningChange(true, 'speech');
      callbacks.onStatus('Listening… speak naturally (tap mic again to stop).', false);

      let latestTranscript = '';
      rec.onresult = (ev) => {
        let combined = '';
        let anyFinal = false;
        for (let i = 0; i < ev.results.length; i++) {
          const r = ev.results[i];
          if (r && r[0] && r[0].transcript) {
            combined += r[0].transcript;
          }
          if (r && r.isFinal) anyFinal = true;
        }
        latestTranscript = combined.trim();
        if (latestTranscript) {
          callbacks.onTranscript(latestTranscript, anyFinal);
        }
      };

      rec.onerror = (ev) => {
        const errCode = ev?.error || '';
        if (errCode === 'not-allowed' || errCode === 'service-not-allowed') {
          callbacks.onStatus('Microphone permission was blocked. Allow mic access in your browser to use voice input.', true);
        } else if (errCode === 'no-speech') {
          callbacks.onStatus('No speech heard — tap the mic and speak clearly.', true);
        } else if (errCode === 'network' || errCode === 'language-not-supported') {
          // Seamless fallback to MediaRecorder + Gemini transcribe
          this.recognition = null;
          void this.startAudioFallback(targetId, callbacks);
          return;
        } else if (errCode !== 'aborted') {
          callbacks.onStatus('Could not capture voice right now. Please try again or type.', true);
        }
        this.recognition = null;
        this.activeTargetId = '';
        this.activeCallbacks = null;
        callbacks.onListeningChange(false, 'idle');
      };

      rec.onend = () => {
        if (this.recognition === rec) {
          this.recognition = null;
          this.activeTargetId = '';
          this.activeCallbacks = null;
          callbacks.onListeningChange(false, 'idle');
          if (latestTranscript) {
            callbacks.onStatus('Voice captured — review the text and tap submit.', false);
          }
        }
      };

      rec.start();
    } catch {
      void this.startAudioFallback(targetId, callbacks);
    }
  }

  private async startAudioFallback(
    targetId: string,
    callbacks: VoiceSessionCallbacks
  ): Promise<void> {
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      callbacks.onStatus('Voice transcription needs an internet connection on this browser.', true);
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      this.mediaStream = stream;
      this.audioChunks = [];

      const preferredTypes = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg'];
      const chosenType = preferredTypes.find((t) => MediaRecorder.isTypeSupported(t)) || '';
      const recorder = chosenType ? new MediaRecorder(stream, { mimeType: chosenType }) : new MediaRecorder(stream);

      this.mediaRecorder = recorder;
      this.activeTargetId = targetId;
      this.activeCallbacks = callbacks;
      callbacks.onListeningChange(true, 'recording');
      callbacks.onStatus('Recording voice clip (up to 20s)… tap mic again to transcribe.', false);

      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) this.audioChunks.push(ev.data);
      };

      recorder.onstop = () => {
        if (this.recordStopTimer) {
          clearTimeout(this.recordStopTimer);
          this.recordStopTimer = null;
        }
        const mime = (recorder.mimeType || chosenType || 'audio/webm').split(';')[0];
        const blob = new Blob(this.audioChunks, { type: mime });
        this.audioChunks = [];
        this.mediaRecorder = null;
        this.releaseStream();

        void this.transcribeBlob(blob, mime, callbacks);
      };

      recorder.start();
      this.recordStopTimer = setTimeout(() => {
        if (this.mediaRecorder && this.mediaRecorder.state === 'recording') {
          this.mediaRecorder.stop();
        }
      }, 20000);
    } catch {
      this.releaseStream();
      this.activeTargetId = '';
      this.activeCallbacks = null;
      callbacks.onListeningChange(false, 'idle');
      callbacks.onStatus('Microphone access was denied. Enable mic permission or type your note.', true);
    }
  }

  private async transcribeBlob(
    blob: Blob,
    mimeType: string,
    callbacks: VoiceSessionCallbacks
  ): Promise<void> {
    callbacks.onListeningChange(true, 'transcribing');
    callbacks.onStatus('Transcribing your voice note…', false);

    try {
      const base64 = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => {
          const result = typeof reader.result === 'string' ? reader.result : '';
          const idx = result.indexOf(',');
          resolve(idx !== -1 ? result.slice(idx + 1) : '');
        };
        reader.onerror = () => reject(new Error('Could not read audio clip.'));
        reader.readAsDataURL(blob);
      });

      if (!base64 || base64.length > 2_750_000) {
        throw new Error('Voice clip was too long. Please keep it under 20 seconds.');
      }

      const res = await fetch('./api/ai', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mode: 'transcribe',
          audio: { mimeType, data: base64 },
        }),
      });
      const data = (await res.json().catch(() => null)) as { transcript?: string; error?: string } | null;
      if (!res.ok || !data?.transcript) {
        throw new Error(data?.error || 'Could not transcribe voice clip right now.');
      }
      callbacks.onTranscript(data.transcript, true);
      callbacks.onStatus('Voice transcribed — review the text and tap submit.', false);
    } catch (err) {
      callbacks.onStatus(err instanceof Error ? err.message : 'Voice transcription failed.', true);
    } finally {
      this.activeTargetId = '';
      this.activeCallbacks = null;
      callbacks.onListeningChange(false, 'idle');
    }
  }
}
