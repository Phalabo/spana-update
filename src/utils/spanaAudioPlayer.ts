import { safeTryParseJson } from './safeFetchJson';

/**
 * Reliable auto-play voice engine for Spana.
 * Uses server-cached Gemini TTS audio via an unlocked Web Audio AudioContext,
 * with a rock-solid chunked Browser SpeechSynthesis fallback that avoids
 * Chrome's cancel()+speak() drop bug, utterance GC bug, and 15s cutoff bug.
 */

let sharedAudioCtx: AudioContext | null = null;
let audioUnlocked = false;
let speechSynthPrimed = false;
let unlockerInstalled = false;

const TTS_CLIENT_CACHE_MAX = 40;
const ttsBase64Cache = new Map<string, string>();
const ttsInflightCache = new Map<string, Promise<string | null>>();
const decodedBufferCache = new Map<string, AudioBuffer>();
let ttsQuotaCooldownUntil = 0;

let activeSourceNode: AudioBufferSourceNode | null = null;
let activeHtmlAudio: HTMLAudioElement | null = null;
let activeHtmlAudioUrl: string | null = null;
let pendingBlockedPlay: (() => void) | null = null;
let currentPlaySeq = 0;
let lastSynthCancelAt = 0;
let synthDelayTimer: number | null = null;
let synthWatchdogTimer: number | null = null;
const activeUtterances = new Set<SpeechSynthesisUtterance>();

function isTtsInCooldown(): boolean {
  return Date.now() < ttsQuotaCooldownUntil;
}

function setBoundedCache<T>(map: Map<string, T>, key: string, value: T): void {
  if (map.has(key)) {
    map.delete(key);
  } else if (map.size >= TTS_CLIENT_CACHE_MAX) {
    const oldest = map.keys().next().value;
    if (oldest !== undefined) {
      map.delete(oldest);
    }
  }
  map.set(key, value);
}

function getAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const Ctx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctx) return null;
  if (!sharedAudioCtx) {
    try {
      sharedAudioCtx = new Ctx();
    } catch {
      return null;
    }
  }
  return sharedAudioCtx;
}

function primeBrowserSpeechSynthesis(): void {
  if (typeof window === 'undefined' || !('speechSynthesis' in window) || speechSynthPrimed) {
    return;
  }
  try {
    const synth = window.speechSynthesis;
    // Touch getVoices() early so Chrome populates system voices asynchronously
    synth.getVoices();
    if (synth.paused) {
      synth.resume();
    }
    if (!synth.speaking && !synth.pending) {
      const primer = new SpeechSynthesisUtterance(' ');
      primer.volume = 0;
      primer.rate = 10;
      activeUtterances.add(primer);
      const cleanup = () => {
        activeUtterances.delete(primer);
      };
      primer.onend = cleanup;
      primer.onerror = cleanup;
      synth.speak(primer);
    }
    speechSynthPrimed = true;
  } catch {
    // Ignore browser speech priming errors
  }
}

export function isSpanaAudioUnlocked(): boolean {
  const ctx = getAudioContext();
  return audioUnlocked || Boolean(ctx && ctx.state === 'running');
}

export function unlockSpanaAudio(): void {
  const ctx = getAudioContext();
  if (ctx) {
    if (ctx.state === 'suspended') {
      void ctx.resume().catch(() => {});
    }
    try {
      const buffer = ctx.createBuffer(1, 1, 22050);
      const source = ctx.createBufferSource();
      source.buffer = buffer;
      source.connect(ctx.destination);
      source.start(0);
    } catch {
      // ignore unlock buffer errors
    }
  }

  primeBrowserSpeechSynthesis();
  audioUnlocked = true;

  if (pendingBlockedPlay) {
    const fn = pendingBlockedPlay;
    pendingBlockedPlay = null;
    fn();
  }
}

export function installSpanaAudioUnlocker(): void {
  if (typeof window === 'undefined' || unlockerInstalled) return;
  unlockerInstalled = true;

  if ('speechSynthesis' in window) {
    try {
      window.speechSynthesis.getVoices();
    } catch {
      // ignore voice preload errors
    }
  }

  const onGesture = (e: Event) => {
    if ((e.target as HTMLElement | null)?.closest?.('[data-voice-toggle="true"]')) {
      return;
    }
    unlockSpanaAudio();
  };

  window.addEventListener('pointerdown', onGesture, { capture: true, passive: true });
  window.addEventListener('touchstart', onGesture, { capture: true, passive: true });
  window.addEventListener('click', onGesture, { capture: true, passive: true });
  window.addEventListener('keydown', onGesture, { capture: true, passive: true });
}

function clearSynthTimers(): void {
  if (synthDelayTimer !== null && typeof window !== 'undefined') {
    window.clearTimeout(synthDelayTimer);
    synthDelayTimer = null;
  }
  if (synthWatchdogTimer !== null && typeof window !== 'undefined') {
    window.clearTimeout(synthWatchdogTimer);
    synthWatchdogTimer = null;
  }
}

export function stopSpanaAudio(): void {
  currentPlaySeq += 1;
  pendingBlockedPlay = null;
  clearSynthTimers();

  if (activeSourceNode) {
    try {
      activeSourceNode.onended = null;
      activeSourceNode.stop();
      activeSourceNode.disconnect();
    } catch {
      // ignore already stopped source
    }
    activeSourceNode = null;
  }

  if (activeHtmlAudio) {
    try {
      activeHtmlAudio.onended = null;
      activeHtmlAudio.onerror = null;
      activeHtmlAudio.pause();
      activeHtmlAudio.currentTime = 0;
    } catch {
      // ignore audio stop errors
    }
    activeHtmlAudio = null;
  }

  if (activeHtmlAudioUrl) {
    URL.revokeObjectURL(activeHtmlAudioUrl);
    activeHtmlAudioUrl = null;
  }

  if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
    try {
      const synth = window.speechSynthesis;
      // Only cancel when actually speaking/pending so we avoid Chrome's idle cancel()+speak() drop bug
      if (synth.speaking || synth.pending) {
        synth.cancel();
        lastSynthCancelAt = Date.now();
      }
      activeUtterances.clear();
    } catch {
      // ignore speechSynthesis cancel errors
    }
  }
}

export function cleanTextForSpeech(text: string): string {
  return text
    .replace(/[*_`#•]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export async function fetchSpanaTtsBase64(text: string): Promise<string | null> {
  const clean = cleanTextForSpeech(text);
  if (!clean) return null;

  const cached = ttsBase64Cache.get(clean);
  if (cached) return cached;

  if (isTtsInCooldown()) return null;

  const inflight = ttsInflightCache.get(clean);
  if (inflight) return inflight;

  const promise = (async () => {
    try {
      const res = await fetch('/api/gemini/tts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: clean }),
      });
      const data = await safeTryParseJson<any>(res);
      if (res.status === 402 || res.status === 429 || data?.quotaExhausted || data?.billingDepleted) {
        const retrySecs = Number(data?.retryAfterSeconds);
        const cooldownSecs =
          Number.isFinite(retrySecs) && retrySecs > 0 ? Math.min(Math.max(retrySecs, 30), 6 * 3600) : 300;
        ttsQuotaCooldownUntil = Date.now() + cooldownSecs * 1000;
        return null;
      }
      if (!res.ok) {
        ttsQuotaCooldownUntil = Date.now() + 60_000;
        return null;
      }
      if (data?.audioBase64 && typeof data.audioBase64 === 'string') {
        setBoundedCache(ttsBase64Cache, clean, data.audioBase64);
        return data.audioBase64;
      }
      return null;
    } catch {
      ttsQuotaCooldownUntil = Date.now() + 30_000;
      return null;
    } finally {
      ttsInflightCache.delete(clean);
    }
  })();

  ttsInflightCache.set(clean, promise);
  return promise;
}

export function preloadSpanaTts(text: string): void {
  if (typeof window === 'undefined' || !text.trim() || isTtsInCooldown()) return;
  void fetchSpanaTtsBase64(text);
}

function base64ToUint8Array(base64: string): Uint8Array<ArrayBuffer> {
  const normalized = base64
    .replace(/^data:[^;]+;base64,/i, '')
    .replace(/-/g, '+')
    .replace(/_/g, '/')
    .replace(/\s+/g, '');
  const padLen = (4 - (normalized.length % 4)) % 4;
  const padded = padLen > 0 ? normalized + '='.repeat(padLen) : normalized;
  const binary = atob(padded);
  const buffer = new ArrayBuffer(binary.length);
  const bytes = new Uint8Array(buffer);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function splitTextForSpeech(text: string, maxLen = 170): string[] {
  const sentences = text.match(/[^.!?]+[.!?]*/g) || [text];
  const chunks: string[] = [];
  let current = '';

  for (const rawSentence of sentences) {
    const sentence = rawSentence.trim();
    if (!sentence) continue;

    if ((current + ' ' + sentence).trim().length <= maxLen) {
      current = (current + ' ' + sentence).trim();
    } else {
      if (current) chunks.push(current);
      if (sentence.length <= maxLen) {
        current = sentence;
      } else {
        // Split very long sentences by commas or word boundaries
        const words = sentence.split(/\s+/);
        let piece = '';
        for (const word of words) {
          if ((piece + ' ' + word).trim().length <= maxLen) {
            piece = (piece + ' ' + word).trim();
          } else {
            if (piece) chunks.push(piece);
            piece = word;
          }
        }
        current = piece;
      }
    }
  }
  if (current) chunks.push(current);
  return chunks.length > 0 ? chunks : [text];
}

function pickPreferredFemaleEnglishVoice(synth: SpeechSynthesis): SpeechSynthesisVoice | null {
  const voices = synth.getVoices();
  if (!voices || voices.length === 0) return null;
  return (
    voices.find((v) => /en[-_]za/i.test(v.lang) && /female|libby|leah|tessa|kore/i.test(v.name)) ||
    voices.find(
      (v) =>
        /en/i.test(v.lang) &&
        /female|samantha|karen|victoria|libby|sonia|aria|jenny|zira|hazel|susan|natural|google uk english female|google us english/i.test(
          v.name
        )
    ) ||
    voices.find((v) => /en[-_]za|en[-_]gb|en[-_]us|en/i.test(v.lang)) ||
    null
  );
}

function speakWithBrowserSynthesis(
  cleanText: string,
  seq: number,
  callbacks?: {
    onStart?: () => void;
    onEnd?: () => void;
    onBlocked?: () => void;
  }
): boolean {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
    return false;
  }

  const synth = window.speechSynthesis;
  const chunks = splitTextForSpeech(cleanText);
  let hasNotifiedStart = false;

  const beginChunks = () => {
    if (currentPlaySeq !== seq) return;
    try {
      if (synth.paused) {
        synth.resume();
      }
    } catch {
      // ignore resume errors
    }

    const preferredVoice = pickPreferredFemaleEnglishVoice(synth);

    const speakChunkAt = (index: number) => {
      if (currentPlaySeq !== seq) return;
      if (index >= chunks.length) {
        clearSynthTimers();
        callbacks?.onEnd?.();
        return;
      }

      const chunkText = chunks[index];
      const utterance = new SpeechSynthesisUtterance(chunkText);
      if (preferredVoice) {
        utterance.voice = preferredVoice;
      }
      utterance.rate = 1.02;
      utterance.pitch = 1.05;
      utterance.volume = 1;

      activeUtterances.add(utterance);
      let chunkSettled = false;
      let chunkStarted = false;

      const finishChunk = (advance: boolean) => {
        if (chunkSettled) return;
        chunkSettled = true;
        clearSynthTimers();
        activeUtterances.delete(utterance);
        if (currentPlaySeq !== seq) return;
        if (advance) {
          speakChunkAt(index + 1);
        } else {
          callbacks?.onEnd?.();
        }
      };

      utterance.onstart = () => {
        if (currentPlaySeq !== seq) return;
        chunkStarted = true;
        if (!hasNotifiedStart) {
          hasNotifiedStart = true;
          callbacks?.onStart?.();
        }
      };

      utterance.onend = () => {
        finishChunk(true);
      };

      utterance.onerror = (ev) => {
        if (currentPlaySeq !== seq) {
          activeUtterances.delete(utterance);
          return;
        }
        clearSynthTimers();
        activeUtterances.delete(utterance);
        if (!chunkStarted && (ev.error === 'not-allowed' || ev.error === 'audio-busy')) {
          chunkSettled = true;
          callbacks?.onBlocked?.();
        } else if (ev.error === 'interrupted' || ev.error === 'canceled') {
          chunkSettled = true;
          callbacks?.onEnd?.();
        } else {
          finishChunk(true);
        }
      };

      try {
        if (synth.paused) {
          synth.resume();
        }
        synth.speak(utterance);
        if (!hasNotifiedStart) {
          hasNotifiedStart = true;
          callbacks?.onStart?.();
        }

        // Watchdog: protect against Chromium stalled utterances so playback advances & never hangs busy
        const maxDurationMs = Math.max(9000, chunkText.length * 140);
        synthWatchdogTimer = window.setTimeout(() => {
          if (currentPlaySeq !== seq || chunkSettled) return;
          if (!chunkStarted && !synth.speaking && !synth.pending) {
            chunkSettled = true;
            activeUtterances.delete(utterance);
            if (index === 0 && !isSpanaAudioUnlocked()) {
              callbacks?.onBlocked?.();
            } else {
              callbacks?.onEnd?.();
            }
            return;
          }
          finishChunk(true);
        }, maxDurationMs);
      } catch {
        activeUtterances.delete(utterance);
        callbacks?.onEnd?.();
      }
    };

    speakChunkAt(0);
  };

  try {
    if (synth.speaking || synth.pending) {
      synth.cancel();
      lastSynthCancelAt = Date.now();
    }
    const elapsedSinceCancel = Date.now() - lastSynthCancelAt;
    const waitMs = elapsedSinceCancel < 80 ? 80 - elapsedSinceCancel : 0;

    if (waitMs > 0) {
      synthDelayTimer = window.setTimeout(beginChunks, waitMs);
    } else {
      beginChunks();
    }
    return true;
  } catch {
    return false;
  }
}

export async function playSpanaSpeech(
  text: string,
  callbacks?: {
    onLoading?: () => void;
    onStart?: () => void;
    onEnd?: () => void;
    onBlocked?: () => void;
  }
): Promise<void> {
  const clean = cleanTextForSpeech(text);
  if (!clean) {
    callbacks?.onEnd?.();
    return;
  }

  installSpanaAudioUnlocker();
  stopSpanaAudio();
  const seq = currentPlaySeq;

  if (!ttsBase64Cache.has(clean) && !isTtsInCooldown()) {
    callbacks?.onLoading?.();
  }

  const fallbackToBrowserVoice = () => {
    if (currentPlaySeq !== seq) return;
    const started = speakWithBrowserSynthesis(clean, seq, {
      onStart: callbacks?.onStart,
      onEnd: callbacks?.onEnd,
      onBlocked: () => {
        if (currentPlaySeq === seq) {
          pendingBlockedPlay = () => {
            if (currentPlaySeq === seq) {
              speakWithBrowserSynthesis(clean, seq, callbacks);
            }
          };
          callbacks?.onBlocked?.();
        }
      },
    });
    if (!started && currentPlaySeq === seq) {
      callbacks?.onEnd?.();
    }
  };

  const base64Audio = await fetchSpanaTtsBase64(clean);
  if (currentPlaySeq !== seq) return;

  if (!base64Audio) {
    fallbackToBrowserVoice();
    return;
  }

  let bytes: Uint8Array<ArrayBuffer>;
  try {
    bytes = base64ToUint8Array(base64Audio);
  } catch {
    fallbackToBrowserVoice();
    return;
  }

  // Attempt 1: Web Audio API (most reliable inside unlocked sessions & iframes)
  const ctx = getAudioContext();
  if (ctx) {
    try {
      let audioBuffer = decodedBufferCache.get(clean);
      if (!audioBuffer) {
        const arrayBuf = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
        audioBuffer = await ctx.decodeAudioData(arrayBuf);
        setBoundedCache(decodedBufferCache, clean, audioBuffer);
      }
      if (currentPlaySeq !== seq) return;

      const startBufferNode = () => {
        if (currentPlaySeq !== seq) return;
        try {
          const source = ctx.createBufferSource();
          source.buffer = audioBuffer!;
          source.connect(ctx.destination);
          activeSourceNode = source;
          source.onended = () => {
            if (activeSourceNode === source) {
              activeSourceNode = null;
            }
            if (currentPlaySeq === seq) {
              callbacks?.onEnd?.();
            }
          };
          source.start(0);
          callbacks?.onStart?.();
        } catch {
          if (currentPlaySeq === seq) {
            callbacks?.onEnd?.();
          }
        }
      };

      if (ctx.state === 'suspended') {
        try {
          await ctx.resume();
        } catch {
          // Ignore resume failure before first user gesture
        }
      }

      if (currentPlaySeq !== seq) return;

      if (ctx.state === 'running') {
        startBufferNode();
        return;
      }

      // Context suspended before first gesture -> try HTMLAudioElement once
      const blob = new Blob([bytes], { type: 'audio/wav' });
      const url = URL.createObjectURL(blob);
      activeHtmlAudioUrl = url;
      const htmlAudio = new Audio(url);
      activeHtmlAudio = htmlAudio;

      htmlAudio.onended = () => {
        if (activeHtmlAudio === htmlAudio) activeHtmlAudio = null;
        if (activeHtmlAudioUrl === url) {
          URL.revokeObjectURL(url);
          activeHtmlAudioUrl = null;
        }
        if (currentPlaySeq === seq) {
          callbacks?.onEnd?.();
        }
      };
      htmlAudio.onerror = () => {
        if (currentPlaySeq === seq) {
          callbacks?.onEnd?.();
        }
      };

      try {
        await htmlAudio.play();
        if (currentPlaySeq === seq) {
          audioUnlocked = true;
          callbacks?.onStart?.();
        }
        return;
      } catch {
        if (activeHtmlAudio === htmlAudio) activeHtmlAudio = null;
        if (activeHtmlAudioUrl === url) {
          URL.revokeObjectURL(url);
          activeHtmlAudioUrl = null;
        }
        if (currentPlaySeq === seq) {
          pendingBlockedPlay = startBufferNode;
          callbacks?.onBlocked?.();
        }
        return;
      }
    } catch {
      // Fall through to plain HTMLAudioElement playback
    }
  }

  // Attempt 2: Plain HTMLAudioElement fallback
  const playHtmlAudio = () => {
    if (currentPlaySeq !== seq) return;
    try {
      const blob = new Blob([bytes], { type: 'audio/wav' });
      const url = URL.createObjectURL(blob);
      activeHtmlAudioUrl = url;
      const audio = new Audio(url);
      activeHtmlAudio = audio;
      audio.onended = () => {
        if (activeHtmlAudio === audio) activeHtmlAudio = null;
        if (activeHtmlAudioUrl === url) {
          URL.revokeObjectURL(url);
          activeHtmlAudioUrl = null;
        }
        if (currentPlaySeq === seq) {
          callbacks?.onEnd?.();
        }
      };
      audio.onerror = () => {
        if (currentPlaySeq === seq) {
          fallbackToBrowserVoice();
        }
      };
      void audio.play().then(
        () => {
          if (currentPlaySeq === seq) {
            audioUnlocked = true;
            callbacks?.onStart?.();
          }
        },
        () => {
          if (currentPlaySeq === seq) {
            pendingBlockedPlay = playHtmlAudio;
            callbacks?.onBlocked?.();
          }
        }
      );
    } catch {
      fallbackToBrowserVoice();
    }
  };

  playHtmlAudio();
}
