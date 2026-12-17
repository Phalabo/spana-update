import React, { useState, useRef, useEffect, useCallback, useMemo } from 'react';
import { Send, User, ArrowRight, Mic, MicOff, RefreshCw, Check, Undo2, Redo2, Layers, Volume2, VolumeX, Square, Award, Wrench, Languages, FileText, Download, RotateCcw, Mail } from 'lucide-react';
import { ChatMessage, ErrorDiagnostics, ResumeData, TargetJob, OptimizationTip } from '../types/resume';
import { computeCvCompleteness, isResumeCompleted } from '../utils/matchingEngine';
import { SpanaReactionAvatar } from './SpanaReactionAvatar';
import { type SpanaReactionState } from '../utils/spanaReactions';
import {
  installSpanaAudioUnlocker,
  unlockSpanaAudio,
  stopSpanaAudio,
  playSpanaSpeech,
  preloadSpanaTts,
} from '../utils/spanaAudioPlayer';
import { parseApiResponseJson } from '../utils/safeFetchJson';
import { getMicPermissionCookie, setMicPermissionCookie } from '../utils/cookieUtils';

const autoSpokenMessageKeys = new Set<string>();

function getSkillTierFromSlider(level: number): string {
  if (level >= 90) return 'Expert';
  if (level >= 70) return 'Advanced';
  if (level >= 40) return 'Intermediate';
  return 'Beginner';
}

function getLanguageProficiencyFromSlider(level: number): string {
  if (level >= 90) return 'Native';
  if (level >= 70) return 'Fluent';
  if (level >= 40) return 'Conversational';
  return 'Basic';
}

function languageProficiencyToSlider(prof?: string, explicitLevel?: number): number {
  if (typeof explicitLevel === 'number' && Number.isFinite(explicitLevel)) {
    return Math.max(10, Math.min(100, Math.round(explicitLevel)));
  }
  const p = String(prof || '').toLowerCase();
  if (p.includes('native') || p.includes('home') || p.includes('mother')) return 100;
  if (p.includes('fluent') || p.includes('proficient') || p.includes('advanced')) return 85;
  if (p.includes('conversational') || p.includes('intermediate')) return 60;
  if (p.includes('basic') || p.includes('beginner') || p.includes('elementary')) return 30;
  return 80;
}

interface ChatPanelProps {
  messages: ChatMessage[];
  onSendMessage: (text: string) => Promise<void>;
  isProcessing: boolean;
  targetJob: TargetJob;
  onOpenTargetModal?: () => void;
  onOpenStepForm?: () => void;
  onOpenApprove?: () => void;
  activeOptimizationTips?: OptimizationTip[];
  onApplyTip?: (tip: OptimizationTip) => void;
  recentDiffNotice: string | null;
  onUndo?: () => void;
  canUndo?: boolean;
  onRedo?: () => void;
  canRedo?: boolean;
  showPreview?: boolean;
  onTogglePreview?: () => void;
  resume?: ResumeData;
  onUpdateResume?: (updated: ResumeData) => void;
  onTailorSummaryRequest?: () => void;
  activeViewMode?: 'chat' | 'form';
  onViewModeChange?: (mode: 'chat' | 'form') => void;
  onSelectFormStep?: (step: number) => void;
  onSelectSummaryOption?: (summaryText: string, toneName: string, messageId: string) => void;
  isBackgroundProcessing?: boolean;
  pendingAnswerCount?: number;
  failedAnswerCount?: number;
  onProcessPendingAnswers?: () => void;
  onTroubleshootAndRecover?: (retryPrompt?: string) => void;
  onSendErrorFeedback?: (
    errorMessage: string,
    note?: string,
    diagnostics?: ErrorDiagnostics
  ) => Promise<void> | void;
  onOpenFullPreview?: () => void;
  cvTimerText?: string | null;
  isBuildActive?: boolean;
  onHeaderRevealChange?: (collapsed: boolean) => void;
}

export const ChatPanel: React.FC<ChatPanelProps> = ({
  messages,
  onSendMessage,
  isProcessing,
  onOpenStepForm,
  onOpenApprove,
  recentDiffNotice,
  onUndo,
  canUndo = false,
  onRedo,
  canRedo = false,
  resume,
  onUpdateResume,
  onViewModeChange,
  onSelectSummaryOption,
  isBackgroundProcessing = false,
  pendingAnswerCount = 0,
  failedAnswerCount = 0,
  onProcessPendingAnswers,
  onTroubleshootAndRecover,
  onSendErrorFeedback,
  onOpenFullPreview,
  cvTimerText,
  isBuildActive = true,
  onHeaderRevealChange,
}) => {
  const handleOpenReview = () => {
    if (onOpenStepForm) {
      onOpenStepForm();
    } else if (onViewModeChange) {
      onViewModeChange('form');
    }
  };

  const handleOpenPreview = () => {
    if (onOpenApprove) {
      onOpenApprove();
    } else if (onOpenFullPreview) {
      onOpenFullPreview();
    }
  };

  const [inputText, setInputText] = useState('');
  const [isListening, setIsListening] = useState(false);
  const [isTranscribing, setIsTranscribing] = useState(false);
  const [micError, setMicError] = useState<string | null>(null);
  const [micPermissionState, setMicPermissionState] = useState<'granted' | 'denied' | null>(() =>
    getMicPermissionCookie()
  );
  const [voiceEnabled, setVoiceEnabled] = useState<boolean>(true);
  const [speakingMessageId, setSpeakingMessageId] = useState<string | null>(null);
  const [loadingVoiceMessageId, setLoadingVoiceMessageId] = useState<string | null>(null);
  const [sentFeedbackIds, setSentFeedbackIds] = useState<Record<string, boolean>>({});
  const [sendingFeedbackId, setSendingFeedbackId] = useState<string | null>(null);
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const chatFeedScrollRef = useRef<HTMLDivElement>(null);
  const lastScrollTopRef = useRef<number>(0);
  const touchStartYRef = useRef<number | null>(null);
  const programmaticScrollAtRef = useRef<number>(0);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const speakingMessageIdRef = useRef<string | null>(null);
  speakingMessageIdRef.current = speakingMessageId;
  const loadingVoiceMessageIdRef = useRef<string | null>(null);
  loadingVoiceMessageIdRef.current = loadingVoiceMessageId;
  const voiceReqIdRef = useRef<number>(0);
  const voiceEnabledRef = useRef<boolean>(voiceEnabled);
  voiceEnabledRef.current = voiceEnabled;
  const isAudioBusyRef = useRef<boolean>(false);
  const prevMsgCountRef = useRef<number>(messages.length);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const recognitionRef = useRef<any>(null);
  const speechQueueRef = useRef<Array<{ id: string; text: string }>>([]);

  useEffect(() => {
    installSpanaAudioUnlocker();
  }, []);

  useEffect(() => {
    if (typeof navigator === 'undefined' || !navigator.permissions?.query) return;
    let cancelled = false;
    let permStatus: PermissionStatus | null = null;
    const syncFromStatus = (state: PermissionState) => {
      if (cancelled) return;
      if (state === 'granted') {
        setMicPermissionCookie('granted');
        setMicPermissionState('granted');
      } else if (state === 'denied') {
        setMicPermissionCookie('denied');
        setMicPermissionState('denied');
      }
    };
    navigator.permissions
      .query({ name: 'microphone' as PermissionName })
      .then((status) => {
        if (cancelled) return;
        permStatus = status;
        syncFromStatus(status.state);
        status.onchange = () => syncFromStatus(status.state);
      })
      .catch(() => {
        // Ignore Permissions API unsupported browsers
      });
    return () => {
      cancelled = true;
      if (permStatus) {
        permStatus.onchange = null;
      }
    };
  }, []);

  const stopSpeaking = useCallback(() => {
    voiceReqIdRef.current += 1;
    speechQueueRef.current = [];
    isAudioBusyRef.current = false;
    stopSpanaAudio();
    setSpeakingMessageId(null);
    setLoadingVoiceMessageId(null);
  }, []);

  useEffect(() => {
    if (!voiceEnabled || !isBuildActive) {
      stopSpeaking();
    }
  }, [voiceEnabled, isBuildActive, stopSpeaking]);

  const releaseMicResources = useCallback(() => {
    if (mediaStreamRef.current) {
      mediaStreamRef.current.getTracks().forEach((track) => track.stop());
      mediaStreamRef.current = null;
    }
    mediaRecorderRef.current = null;
    if (recognitionRef.current) {
      try {
        recognitionRef.current.stop();
      } catch {
        // Ignore already stopped recognition
      }
      recognitionRef.current = null;
    }
  }, []);

  useEffect(() => {
    return () => {
      stopSpeaking();
      releaseMicResources();
    };
  }, [stopSpeaking, releaseMicResources]);

  const speakMessageRef = useRef<
    (messageId: string, text: string, opts?: { toggleIfActive?: boolean; queueIfBusy?: boolean; userTriggered?: boolean }) => Promise<void>
  >(async () => {});

  const playNextQueuedSpeech = useCallback(() => {
    if (!voiceEnabledRef.current || speechQueueRef.current.length === 0) return;
    const next = speechQueueRef.current.shift();
    if (next) {
      void speakMessageRef.current(next.id, next.text, { toggleIfActive: false, queueIfBusy: false });
    }
  }, []);

  const speakMessage = useCallback(
    async (
      messageId: string,
      text: string,
      opts: { toggleIfActive?: boolean; queueIfBusy?: boolean; userTriggered?: boolean } = {}
    ) => {
      const clean = text.trim();
      if (!clean) return;

      if (opts.userTriggered) {
        unlockSpanaAudio();
      }

      if (
        opts.toggleIfActive &&
        (speakingMessageIdRef.current === messageId || loadingVoiceMessageIdRef.current === messageId)
      ) {
        stopSpeaking();
        return;
      }

      if (opts.queueIfBusy && isAudioBusyRef.current) {
        const alreadyQueued = speechQueueRef.current.some((q) => q.id === messageId);
        if (
          !alreadyQueued &&
          speakingMessageIdRef.current !== messageId &&
          loadingVoiceMessageIdRef.current !== messageId
        ) {
          speechQueueRef.current.push({ id: messageId, text: clean });
        }
        return;
      }

      stopSpeaking();
      const requestId = ++voiceReqIdRef.current;
      isAudioBusyRef.current = true;

      try {
        await playSpanaSpeech(clean, {
          onLoading: () => {
            if (voiceReqIdRef.current !== requestId) return;
            setLoadingVoiceMessageId(messageId);
          },
          onStart: () => {
            if (voiceReqIdRef.current !== requestId) return;
            setLoadingVoiceMessageId(null);
            setSpeakingMessageId(messageId);
          },
          onEnd: () => {
            if (voiceReqIdRef.current !== requestId) return;
            isAudioBusyRef.current = false;
            setLoadingVoiceMessageId(null);
            setSpeakingMessageId((curr) => (curr === messageId ? null : curr));
            playNextQueuedSpeech();
          },
          onBlocked: () => {
            if (voiceReqIdRef.current !== requestId) return;
            isAudioBusyRef.current = false;
            setLoadingVoiceMessageId(null);
            setSpeakingMessageId(null);
          },
        });
      } catch {
        if (voiceReqIdRef.current === requestId) {
          isAudioBusyRef.current = false;
          setLoadingVoiceMessageId(null);
          setSpeakingMessageId(null);
        }
      }
    },
    [playNextQueuedSpeech, stopSpeaking]
  );

  speakMessageRef.current = speakMessage;

  // Preload opening greeting & auto-speak opening greeting and every new assistant reply (only once Build is active)
  useEffect(() => {
    if (!isBuildActive) return;

    if (messages.length === 1 && prevMsgCountRef.current > 1) {
      autoSpokenMessageKeys.clear();
    }
    prevMsgCountRef.current = messages.length;

    if (messages.length > 0 && messages[0]?.sender === 'assistant' && messages[0]?.text) {
      preloadSpanaTts(messages[0].text);
    }

    if (!voiceEnabled || messages.length === 0) return;
    const latest = messages[messages.length - 1];
    if (latest?.sender !== 'assistant' || !latest.text) return;

    const msgKey = `${latest.id}:${latest.timestamp}`;
    if (autoSpokenMessageKeys.has(msgKey)) return;

    autoSpokenMessageKeys.add(msgKey);
    void speakMessageRef.current(latest.id, latest.text, { toggleIfActive: false, queueIfBusy: false });
  }, [messages, voiceEnabled, isBuildActive]);

  const scrollToBottom = () => {
    programmaticScrollAtRef.current = Date.now();
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  };

  useEffect(() => {
    scrollToBottom();
  }, [messages, isProcessing, recentDiffNotice]);

  const handleChatFeedScroll = useCallback(
    (e: React.UIEvent<HTMLDivElement>) => {
      if (!onHeaderRevealChange) return;
      const el = e.currentTarget;
      const currentTop = el.scrollTop;
      const prevTop = lastScrollTopRef.current;
      lastScrollTopRef.current = currentTop;

      if (currentTop <= 4) {
        onHeaderRevealChange(false);
        return;
      }

      const isUserScroll = Date.now() - programmaticScrollAtRef.current > 450;
      if (isUserScroll && currentTop > prevTop + 10 && currentTop > 36 && el.scrollHeight > el.clientHeight + 24) {
        onHeaderRevealChange(true);
      }
    },
    [onHeaderRevealChange]
  );

  const handleChatFeedWheel = useCallback(
    (e: React.WheelEvent<HTMLDivElement>) => {
      if (!onHeaderRevealChange) return;
      const el = chatFeedScrollRef.current;
      const top = el ? el.scrollTop : 0;
      if (e.deltaY < -4 && top <= 8) {
        onHeaderRevealChange(false);
      } else if (e.deltaY > 12 && top > 28 && el && el.scrollHeight > el.clientHeight + 24) {
        onHeaderRevealChange(true);
      }
    },
    [onHeaderRevealChange]
  );

  const handleChatFeedTouchStart = useCallback((e: React.TouchEvent<HTMLDivElement>) => {
    if (e.touches && e.touches.length > 0) {
      touchStartYRef.current = e.touches[0].clientY;
    }
  }, []);

  const handleChatFeedTouchMove = useCallback(
    (e: React.TouchEvent<HTMLDivElement>) => {
      if (!onHeaderRevealChange || touchStartYRef.current === null || !e.touches || e.touches.length === 0) return;
      const el = chatFeedScrollRef.current;
      const top = el ? el.scrollTop : 0;
      const dy = e.touches[0].clientY - touchStartYRef.current;
      if (dy > 14 && top <= 8) {
        onHeaderRevealChange(false);
      }
    },
    [onHeaderRevealChange]
  );

  const handleSubmit = (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!inputText.trim() || isProcessing) return;
    unlockSpanaAudio();
    stopSpeaking();
    const text = inputText.trim();
    setInputText('');
    onSendMessage(text);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      handleSubmit();
    }
  };

  // Cross-browser microphone capture (MediaRecorder -> Gemini Transcribe, with Web Speech fallback)
  const toggleSpeechRecognition = async () => {
    stopSpeaking();
    setMicError(null);

    if (isTranscribing) return;

    // Stop active recording / recognition if already listening
    if (isListening) {
      if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
        mediaRecorderRef.current.stop();
        return;
      }
      if (recognitionRef.current) {
        try {
          recognitionRef.current.stop();
        } catch {
          // Ignore stop errors
        }
        setIsListening(false);
        return;
      }
      setIsListening(false);
      releaseMicResources();
      return;
    }

    // Prefer MediaRecorder + server-side Gemini transcription (works reliably across browsers & iframes)
    if (typeof navigator !== 'undefined' && navigator.mediaDevices?.getUserMedia && typeof MediaRecorder !== 'undefined') {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          audio: {
            echoCancellation: true,
            noiseSuppression: true,
            autoGainControl: true,
          },
        });
        setMicPermissionCookie('granted');
        setMicPermissionState('granted');
        mediaStreamRef.current = stream;

        const candidateTypes = [
          'audio/webm;codecs=opus',
          'audio/webm',
          'audio/mp4',
          'audio/ogg;codecs=opus',
          'audio/ogg',
        ];
        const supportedMime =
          typeof MediaRecorder.isTypeSupported === 'function'
            ? candidateTypes.find((t) => MediaRecorder.isTypeSupported(t)) || ''
            : '';

        const recorder = supportedMime
          ? new MediaRecorder(stream, { mimeType: supportedMime })
          : new MediaRecorder(stream);

        audioChunksRef.current = [];
        mediaRecorderRef.current = recorder;

        recorder.ondataavailable = (event: BlobEvent) => {
          if (event.data && event.data.size > 0) {
            audioChunksRef.current.push(event.data);
          }
        };

        recorder.onerror = () => {
          setIsListening(false);
          setIsTranscribing(false);
          releaseMicResources();
          setMicError('Could not record audio from your microphone. Please try again.');
        };

        recorder.onstop = async () => {
          const chunks = audioChunksRef.current;
          const mimeType = recorder.mimeType || supportedMime || 'audio/webm';
          audioChunksRef.current = [];
          setIsListening(false);

          if (mediaStreamRef.current) {
            mediaStreamRef.current.getTracks().forEach((t) => t.stop());
            mediaStreamRef.current = null;
          }
          mediaRecorderRef.current = null;

          const audioBlob = new Blob(chunks, { type: mimeType });
          if (audioBlob.size < 250) {
            setMicError('Recording was too short. Tap the mic, speak clearly, then tap again to stop.');
            return;
          }

          setIsTranscribing(true);
          try {
            const base64Audio = await new Promise<string>((resolve, reject) => {
              const reader = new FileReader();
              reader.onloadend = () => {
                const result = typeof reader.result === 'string' ? reader.result : '';
                const commaIdx = result.indexOf(',');
                resolve(commaIdx >= 0 ? result.slice(commaIdx + 1) : '');
              };
              reader.onerror = () => reject(new Error('Failed to read recorded audio'));
              reader.readAsDataURL(audioBlob);
            });

            if (!base64Audio) {
              throw new Error('Empty audio recording');
            }

            const res = await fetch('/api/gemini/transcribe', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
              body: JSON.stringify({ audioBase64: base64Audio, mimeType }),
            });
            const data = await parseApiResponseJson<any>(res, 'Transcription failed with status');
            const transcript = typeof data?.transcript === 'string' ? data.transcript.trim() : '';
            if (transcript) {
              setInputText((prev) => (prev.trim() ? `${prev.trim()} ${transcript}` : transcript));
              inputRef.current?.focus();
            } else {
              setMicError("Didn't catch any speech — try speaking a little closer to your mic.");
            }
          } catch (err: any) {
            const isMicLimit =
              err?.status === 429 ||
              Boolean(err?.quotaExhausted) ||
              Boolean(err?.referToForm) ||
              /\b429\b|rate.?limit|quota|technical difficulties/i.test(String(err?.message || ''));
            setMicError(
              isMicLimit
                ? 'Spana is having some technical difficulties with voice right now. Please type your reply or use the Form to finish editing.'
                : err?.message || 'Could not transcribe audio right now. Please try again.'
            );
          } finally {
            setIsTranscribing(false);
          }
        };

        recorder.start(250);
        setIsListening(true);
        return;
      } catch (err: any) {
        releaseMicResources();
        setIsListening(false);
        const errName = String(err?.name || '');
        if (errName === 'NotAllowedError' || errName === 'PermissionDeniedError' || errName === 'SecurityError') {
          setMicPermissionCookie('denied');
          setMicPermissionState('denied');
          setMicError('Microphone access was blocked. Allow microphone permission in your browser and try again.');
          return;
        }
        if (errName === 'NotFoundError' || errName === 'DevicesNotFoundError') {
          setMicError('No microphone was found on this device.');
          return;
        }
        // Otherwise fall through to Web Speech API if available
      }
    }

    const SpeechRecognition =
      (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;

    if (!SpeechRecognition) {
      setMicError('Microphone voice input is unavailable in this browser. Please type your reply.');
      return;
    }

    try {
      const recognition = new SpeechRecognition();
      recognitionRef.current = recognition;
      recognition.continuous = false;
      recognition.interimResults = false;
      recognition.lang = 'en-ZA';

      recognition.onstart = () => {
        setMicPermissionCookie('granted');
        setMicPermissionState('granted');
        setIsListening(true);
      };

      recognition.onresult = (event: any) => {
        const transcript = event.results?.[0]?.[0]?.transcript || '';
        if (transcript) {
          setInputText((prev) => (prev.trim() ? `${prev.trim()} ${transcript}` : transcript));
          inputRef.current?.focus();
        }
        setIsListening(false);
      };

      recognition.onerror = (event: any) => {
        setIsListening(false);
        recognitionRef.current = null;
        if (event?.error === 'not-allowed' || event?.error === 'service-not-allowed') {
          setMicPermissionCookie('denied');
          setMicPermissionState('denied');
          setMicError('Microphone access was blocked. Allow microphone permission in your browser.');
        } else if (event?.error !== 'aborted') {
          setMicError('Speech recognition could not hear you. Please try again.');
        }
      };

      recognition.onend = () => {
        setIsListening(false);
        recognitionRef.current = null;
      };

      recognition.start();
    } catch {
      setIsListening(false);
      recognitionRef.current = null;
      setMicError('Could not start microphone listening. Please try again.');
    }
  };

  const completionPercentage = computeCvCompleteness(resume).score;
  const isCvComplete = useMemo(() => isResumeCompleted(resume), [resume]);
  const hasUserReplied = useMemo(() => messages.some((m) => m.sender === 'user'), [messages]);
  const isChatbotDone = useMemo(() => {
    if (!hasUserReplied || isProcessing || isBackgroundProcessing) return false;
    const latestAssistant = [...messages]
      .reverse()
      .find((m) => m.sender === 'assistant' && !m.isError);
    return Boolean(
      latestAssistant &&
        messages.indexOf(latestAssistant) > 0 &&
        (latestAssistant.options?.some((o) => o.action === 'open_form' || o.action === 'open_preview') ||
          (isCvComplete && Boolean(resume?.summary?.trim()) && /\b(summary|preview|all set|complete|saved)\b/i.test(latestAssistant.text)))
    );
  }, [hasUserReplied, isProcessing, isBackgroundProcessing, messages, isCvComplete, resume?.summary]);

  const currentReaction: SpanaReactionState = useMemo(() => {
    if (isProcessing) return 'thinking';
    if (isBackgroundProcessing || isTranscribing) return 'processing';
    if (isListening || inputText.trim().length > 0) return 'listening';
    if (recentDiffNotice) return 'saved';
    if (completionPercentage >= 85 && messages.length > 2) return 'approve';
    if (messages.length > 1) return 'encouraging';
    return 'greeting';
  }, [
    isProcessing,
    isBackgroundProcessing,
    isTranscribing,
    isListening,
    inputText,
    recentDiffNotice,
    completionPercentage,
    messages.length,
  ]);

  return (
    <div className="flex flex-col flex-1 min-h-0 w-full h-full bg-slate-50/70 dark:bg-slate-900/60 overflow-hidden relative">
      {/* Messages Feed + Floating Preview Document Button */}
      <div className="relative flex-1 min-h-0 flex flex-col overflow-hidden">
        <div
          ref={chatFeedScrollRef}
          onScroll={handleChatFeedScroll}
          onWheel={handleChatFeedWheel}
          onTouchStart={handleChatFeedTouchStart}
          onTouchMove={handleChatFeedTouchMove}
          className="flex-1 min-h-0 overflow-y-auto px-4 py-4"
        >
          <div className="max-w-3xl mx-auto space-y-4 pb-16">
            {messages.map((message, idx) => {
              const msgTextLower = message.text.toLowerCase();
              const isApiLimitMsg =
                Boolean(message.isApiLimit) ||
                (Boolean(message.isError) &&
                  /\b(rate limit|quota|technical difficulties|429|402|prepayment|credits are depleted)\b/i.test(msgTextLower));
              const msgReaction: SpanaReactionState =
                idx === 0
                  ? 'greeting'
                  : isApiLimitMsg
                  ? 'apologetic'
                  : message.isError || /\b(unable|failed|error|couldn't)\b/i.test(msgTextLower)
                  ? 'error'
                  : /\b(sorry|apolog|double-check|confirm|rate limit|technical difficulties)\b/i.test(msgTextLower)
                  ? 'apologetic'
                  : message.diffNotice
                  ? 'saved'
                  : message.options?.some((o) => o.action === 'open_form')
                  ? 'reviewing'
                  : idx === messages.length - 1
                  ? currentReaction
                  : /\?\s*$/.test(message.text.trim())
                  ? 'curious'
                  : /\b(great|awesome|well done|solid|ready|sharp)\b/i.test(msgTextLower)
                  ? 'happy'
                  : 'encouraging';

              const isAssistant = message.sender === 'assistant';
              return (
                <div
                  key={message.id}
                  className={`flex gap-3 ${isAssistant ? 'items-start' : 'items-start flex-row-reverse'}`}
                >
                  {isAssistant ? (
                    <SpanaReactionAvatar state={msgReaction} size="sm" />
                  ) : (
                    <div className="w-8 h-8 rounded-lg bg-slate-900 dark:bg-white text-white dark:text-slate-900 flex items-center justify-center shrink-0 shadow-xs">
                      <User className="w-4 h-4" />
                    </div>
                  )}

                  <div className="max-w-[85%] space-y-2">
                    <div
                      className={`px-4 py-3 rounded-2xl text-xs sm:text-sm leading-relaxed whitespace-pre-wrap ${
                        isAssistant
                          ? 'bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-100 shadow-2xs border border-slate-200/80 dark:border-slate-700/60 rounded-tl-sm'
                          : 'bg-emerald-600 text-white shadow-xs rounded-tr-sm'
                      }`}
                    >
                      {message.text}
                      {isAssistant && message.text && (
                        <div className="mt-2 pt-1.5 border-t border-slate-100 dark:border-slate-700/60 flex items-center justify-end">
                          <button
                            type="button"
                            onClick={() =>
                              void speakMessage(message.id, message.text, {
                                toggleIfActive: true,
                                userTriggered: true,
                              })
                            }
                            className={`inline-flex items-center gap-1 px-2 py-1.5 rounded-md text-[11px] font-bold transition-colors cursor-pointer ${
                              speakingMessageId === message.id
                                ? 'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-400'
                                : 'text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700/50'
                            }`}
                            title={speakingMessageId === message.id ? 'Stop voice' : 'Listen to Spana'}
                          >
                            {loadingVoiceMessageId === message.id ? (
                              <>
                                <RefreshCw className="w-3 h-3 animate-spin" />
                                <span>Loading voice...</span>
                              </>
                            ) : speakingMessageId === message.id ? (
                              <>
                                <Square className="w-2.5 h-2.5 fill-current" />
                                <span>Stop</span>
                              </>
                            ) : (
                              <>
                                <Volume2 className="w-3 h-3" />
                                <span>Listen</span>
                              </>
                            )}
                          </button>
                        </div>
                      )}
                    </div>

                    {/* Prominent Use Form button first when Spana reaches an API limit */}
                    {isAssistant && isApiLimitMsg && (
                      <div className="flex flex-wrap items-center gap-2 pt-1 animate-fadeIn">
                        <button
                          type="button"
                          onClick={() => {
                            unlockSpanaAudio();
                            stopSpeaking();
                            handleOpenReview();
                          }}
                          className="px-3 py-1.5 rounded-md bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-bold inline-flex items-center gap-1.5 shadow-xs transition-colors cursor-pointer whitespace-nowrap"
                        >
                          <Layers className="w-3.5 h-3.5" />
                          <span>Use Form</span>
                        </button>
                      </div>
                    )}

                    {/* Troubleshooting actions when an assistant turn errored or loading failed */}
                    {isAssistant && message.isError && (
                      <div className="flex flex-wrap items-center gap-1.5 pt-0.5 animate-fadeIn">
                        {message.retryPrompt && (
                          <button
                            type="button"
                            disabled={isProcessing}
                            onClick={() => {
                              unlockSpanaAudio();
                              stopSpeaking();
                              if (onTroubleshootAndRecover) {
                                onTroubleshootAndRecover(message.retryPrompt);
                              } else {
                                void onSendMessage(message.retryPrompt!);
                              }
                            }}
                            className="px-2 sm:px-3 py-1.5 rounded-md bg-slate-900 hover:bg-slate-800 dark:bg-white dark:text-slate-900 dark:hover:bg-slate-100 text-white text-[11px] font-bold inline-flex items-center gap-1 shadow-xs cursor-pointer disabled:opacity-50 whitespace-nowrap"
                          >
                            <RotateCcw className="w-3 h-3" />
                            <span>Retry & Continue</span>
                          </button>
                        )}
                        {onTroubleshootAndRecover && (
                          <button
                            type="button"
                            disabled={isProcessing}
                            onClick={() => {
                              unlockSpanaAudio();
                              stopSpeaking();
                              onTroubleshootAndRecover();
                            }}
                            className="px-2 sm:px-3 py-1.5 rounded-md bg-amber-50 hover:bg-amber-100 dark:bg-amber-950/60 dark:hover:bg-amber-900/60 text-amber-800 dark:text-amber-200 border border-amber-200 dark:border-amber-800 text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer disabled:opacity-50 whitespace-nowrap"
                          >
                            <RefreshCw className="w-3 h-3" />
                            <span>Recap & Fix Unloaded</span>
                          </button>
                        )}
                        {onSendErrorFeedback && (
                          <button
                            type="button"
                            disabled={sendingFeedbackId === message.id || Boolean(sentFeedbackIds[message.id])}
                            onClick={async () => {
                              setSendingFeedbackId(message.id);
                              try {
                                await onSendErrorFeedback(
                                  message.text,
                                  message.retryPrompt,
                                  message.errorDiagnostics
                                );
                                setSentFeedbackIds((prev) => ({ ...prev, [message.id]: true }));
                              } finally {
                                setSendingFeedbackId(null);
                              }
                            }}
                            className={`px-2 sm:px-3 py-1.5 rounded-md text-[11px] font-bold inline-flex items-center gap-1 border transition-colors cursor-pointer disabled:opacity-70 whitespace-nowrap ${
                              sentFeedbackIds[message.id]
                                ? 'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800'
                                : 'bg-rose-50 hover:bg-rose-100 dark:bg-rose-950/60 dark:hover:bg-rose-900/60 text-rose-700 dark:text-rose-200 border-rose-200 dark:border-rose-800'
                            }`}
                          >
                            {sentFeedbackIds[message.id] ? (
                              <>
                                <Check className="w-3 h-3" />
                                <span>Feedback Sent</span>
                              </>
                            ) : (
                              <>
                                <Mail className="w-3 h-3" />
                                <span>{sendingFeedbackId === message.id ? 'Sending...' : 'Send Error Feedback'}</span>
                              </>
                            )}
                          </button>
                        )}
                      </div>
                    )}

                    {/* Interactive career summary options provided by Spana */}
                    {isAssistant && Array.isArray(message.summaryOptions) && message.summaryOptions.length > 0 && (
                      <div className="space-y-2 pt-1 animate-fadeIn">
                        {message.summaryOptions.map((sumOpt, sIdx) => {
                          const isChosen = (resume?.summary || '').trim() === sumOpt.text.trim();
                          return (
                            <div
                              key={`${message.id}-sum-${sIdx}`}
                              className={`p-3 rounded-xl border transition-colors space-y-2 ${
                                isChosen
                                  ? 'border-emerald-500 bg-emerald-50/70 dark:bg-emerald-950/30 shadow-xs'
                                  : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800/90 hover:border-emerald-400'
                              }`}
                            >
                              <div className="flex items-center justify-between gap-2">
                                <span className="text-[11px] font-bold text-slate-800 dark:text-slate-100 flex items-center gap-1.5">
                                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 shrink-0" />
                                  <span>{sumOpt.toneName}</span>
                                </span>
                                <button
                                  type="button"
                                  disabled={isProcessing}
                                  onClick={() => {
                                    unlockSpanaAudio();
                                    stopSpeaking();
                                    if (onSelectSummaryOption) {
                                      onSelectSummaryOption(sumOpt.text, sumOpt.toneName, message.id);
                                    } else {
                                      if (onUpdateResume && resume) {
                                        onUpdateResume({ ...resume, summary: sumOpt.text });
                                      }
                                      void onSendMessage(`I choose the "${sumOpt.toneName}" summary.`);
                                    }
                                  }}
                                  className={`px-2 sm:px-3 py-1.5 rounded-md text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer transition-colors disabled:opacity-50 shrink-0 whitespace-nowrap ${
                                    isChosen
                                      ? 'bg-emerald-600 text-white'
                                      : 'bg-slate-900 hover:bg-emerald-600 text-white dark:bg-white dark:text-slate-900 dark:hover:bg-emerald-500 dark:hover:text-white'
                                  }`}
                                >
                                  {isChosen && <Check className="w-3 h-3" />}
                                  <span>{isChosen ? 'Selected' : 'Choose'}</span>
                                </button>
                              </div>
                              <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                                {sumOpt.text}
                              </p>
                            </div>
                          );
                        })}
                      </div>
                    )}

                    {/* Interactive proficiency sliders for Workplace Tools and Languages */}
                    {isAssistant &&
                      message.sliderPrompt &&
                      (message.sliderPrompt.type === 'tools' || message.sliderPrompt.type === 'languages') &&
                      Array.isArray(message.sliderPrompt.items) &&
                      message.sliderPrompt.items.length > 0 &&
                      resume &&
                      onUpdateResume && (
                        (() => {
                          const sp = message.sliderPrompt!;
                          const isTools = sp.type === 'tools';
                          const isLanguages = sp.type === 'languages';

                          const rowItems: Array<{ name: string; label: string; value: number }> = (() => {
                            if (isLanguages) {
                              const existingLangs = Array.isArray(resume.languages) ? resume.languages : [];
                              const langMap = new Map<string, { language: string; proficiency: string; level?: number }>();
                              for (const rawEntry of existingLangs as Array<string | { language?: string; proficiency?: string; level?: number }>) {
                                const name = typeof rawEntry === 'string' ? rawEntry.trim() : String(rawEntry?.language || '').trim();
                                if (!name) continue;
                                langMap.set(name.toLowerCase(), {
                                  language: name,
                                  proficiency: typeof rawEntry === 'string' ? 'Fluent' : String(rawEntry?.proficiency || 'Fluent'),
                                  level: typeof rawEntry === 'string' ? 80 : rawEntry?.level,
                                });
                              }
                              const names = Array.from(
                                new Set([
                                  ...Array.from(langMap.values()).map((l) => l.language),
                                  ...sp.items.map((s) => String(s || '').trim()).filter(Boolean),
                                ])
                              );
                              return names.map((name) => {
                                const existing = langMap.get(name.toLowerCase());
                                const val = languageProficiencyToSlider(existing?.proficiency, existing?.level);
                                return {
                                  name,
                                  label: getLanguageProficiencyFromSlider(val),
                                  value: val,
                                };
                              });
                            }

                            const sourceList = isTools
                              ? Array.from(
                                  new Set([
                                    ...(Array.isArray(resume.skills?.technical) ? resume.skills.technical : []),
                                    ...(Array.isArray(resume.skills?.tools) ? resume.skills.tools : []),
                                    ...(Array.isArray(resume.certificationsTools) ? resume.certificationsTools : []),
                                    ...sp.items,
                                  ].map((s) => String(s || '').trim()).filter(Boolean))
                                )
                              : Array.from(
                                  new Set([
                                    ...(Array.isArray(resume.aptitudes) ? resume.aptitudes : []),
                                    ...(Array.isArray(resume.skills?.soft) ? resume.skills.soft : []),
                                    ...(Array.isArray(resume.skills?.technical) ? resume.skills.technical : []),
                                    ...sp.items,
                                  ].map((s) => String(s || '').trim()).filter(Boolean))
                                );

                            const levelsMap = resume.skills?.levels || {};
                            return sourceList.map((name) => {
                              const rawVal = levelsMap[name];
                              const val =
                                typeof rawVal === 'number' && Number.isFinite(rawVal)
                                  ? Math.max(10, Math.min(100, Math.round(rawVal)))
                                  : 80;
                              return {
                                name,
                                label: getSkillTierFromSlider(val),
                                value: val,
                              };
                            });
                          })();

                          const handleSlide = (itemName: string, nextVal: number) => {
                            const clamped = Math.max(10, Math.min(100, Math.round(nextVal)));

                            if (isLanguages) {
                              const existingLangs = Array.isArray(resume.languages)
                                ? resume.languages
                                    .map((l: any) =>
                                      typeof l === 'string'
                                        ? { language: l.trim(), proficiency: 'Fluent', level: 80 }
                                        : l && l.language
                                        ? { ...l, language: String(l.language).trim() }
                                        : null
                                    )
                                    .filter(Boolean)
                                : [];
                              const nextProf = getLanguageProficiencyFromSlider(clamped);
                              const idx = existingLangs.findIndex(
                                (l: any) => l.language.toLowerCase() === itemName.trim().toLowerCase()
                              );
                              if (idx >= 0) {
                                existingLangs[idx] = {
                                  ...existingLangs[idx],
                                  language: itemName,
                                  proficiency: nextProf,
                                  level: clamped,
                                };
                              } else {
                                existingLangs.push({
                                  language: itemName,
                                  proficiency: nextProf,
                                  level: clamped,
                                });
                              }
                              onUpdateResume({
                                ...resume,
                                languages: existingLangs,
                              });
                              return;
                            }

                            if (isTools) {
                              const existingTools = Array.isArray(resume.certificationsTools)
                                ? [...resume.certificationsTools]
                                : [];
                              if (!existingTools.some((t) => t.trim().toLowerCase() === itemName.trim().toLowerCase())) {
                                existingTools.push(itemName);
                              }
                              const existingCerts = Array.isArray(resume.certifications)
                                ? [...resume.certifications]
                                : [];
                              if (!existingCerts.some((t) => t.trim().toLowerCase() === itemName.trim().toLowerCase())) {
                                existingCerts.push(itemName);
                              }
                              const existingTech = Array.isArray(resume.skills?.technical)
                                ? [...resume.skills.technical]
                                : [];
                              if (!existingTech.some((t) => t.trim().toLowerCase() === itemName.trim().toLowerCase())) {
                                existingTech.push(itemName);
                              }
                              const existingSkillTools = Array.isArray(resume.skills?.tools)
                                ? [...resume.skills.tools]
                                : [];
                              if (!existingSkillTools.some((t) => t.trim().toLowerCase() === itemName.trim().toLowerCase())) {
                                existingSkillTools.push(itemName);
                              }
                              onUpdateResume({
                                ...resume,
                                certificationsTools: existingTools,
                                certifications: existingCerts,
                                skills: {
                                  ...resume.skills,
                                  technical: existingTech,
                                  tools: existingSkillTools,
                                  levels: {
                                    ...(resume.skills?.levels || {}),
                                    [itemName]: clamped,
                                  },
                                },
                              });
                              return;
                            }

                            const existingAptitudes = Array.isArray(resume.aptitudes)
                              ? [...resume.aptitudes]
                              : [];
                            const existingSoft = Array.isArray(resume.skills?.soft)
                              ? [...resume.skills.soft]
                              : [];
                            if (!existingAptitudes.some((s) => s.trim().toLowerCase() === itemName.trim().toLowerCase())) {
                              existingAptitudes.push(itemName);
                            }
                            if (!existingSoft.some((s) => s.trim().toLowerCase() === itemName.trim().toLowerCase())) {
                              existingSoft.push(itemName);
                            }
                            onUpdateResume({
                              ...resume,
                              aptitudes: existingAptitudes,
                              skills: {
                                ...resume.skills,
                                soft: existingSoft,
                                levels: {
                                  ...(resume.skills?.levels || {}),
                                  [itemName]: clamped,
                                },
                              },
                            });
                          };

                          return (
                            <div className="p-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800/90 space-y-2.5 animate-fadeIn">
                              <div className="flex items-start justify-between gap-2">
                                <div>
                                  <div className="text-xs font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
                                    {isLanguages ? (
                                      <Languages className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
                                    ) : isTools ? (
                                      <Wrench className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
                                    ) : (
                                      <Award className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                                    )}
                                    <span>
                                      {isLanguages
                                        ? 'Languages Proficiency'
                                        : isTools
                                        ? 'Workplace Tools Proficiency'
                                        : 'Aptitudes Proficiency'}
                                    </span>
                                  </div>
                                  <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                                    {sp.explanation ||
                                      (isLanguages
                                        ? 'Move each slider based on how fluent you are in each language.'
                                        : isTools
                                        ? 'Move each slider based on your proficiency with each workplace tool.'
                                        : 'Move each slider based on your strength level.')}
                                  </p>
                                </div>
                              </div>

                              <div className="space-y-2">
                                {rowItems.map((row, rIdx) => (
                                  <div
                                    key={`${row.name}-${rIdx}`}
                                    className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-900/70 border border-slate-200/80 dark:border-slate-700/80 space-y-1.5"
                                  >
                                    <div className="flex items-center justify-between gap-2 text-xs">
                                      <span className="font-semibold text-slate-900 dark:text-white truncate">
                                        {row.name}
                                      </span>
                                      <span className="text-[11px] font-medium text-emerald-700 dark:text-emerald-400 tabular-nums shrink-0">
                                        {row.label} · {row.value}%
                                      </span>
                                    </div>
                                    <input
                                      type="range"
                                      min={10}
                                      max={100}
                                      step={5}
                                      aria-label={`${row.name} proficiency`}
                                      value={row.value}
                                      onChange={(e) => handleSlide(row.name, Number(e.target.value))}
                                      className="w-full h-1.5 accent-emerald-600 dark:accent-emerald-400 cursor-pointer"
                                    />
                                    <div className="flex justify-between text-[10px] text-slate-400">
                                      {isLanguages ? (
                                        <>
                                          <span>Basic</span>
                                          <span>Conversational</span>
                                          <span>Native</span>
                                        </>
                                      ) : (
                                        <>
                                          <span>Beginner</span>
                                          <span>Intermediate</span>
                                          <span>Expert</span>
                                        </>
                                      )}
                                    </div>
                                  </div>
                                ))}
                              </div>
                            </div>
                          );
                        })()
                      )}

                    {/* Interactive options / quick choices provided by the AI */}
                    {isAssistant && (() => {
                      const rawOptions = Array.isArray(message.options) ? message.options : [];
                      const visibleOptions = rawOptions.filter((opt) => {
                        if (opt.action === 'open_form' && isApiLimitMsg) {
                          return false;
                        }
                        if (opt.action !== 'open_form' && opt.action !== 'open_preview') {
                          return idx === messages.length - 1;
                        }
                        // On welcome-back saved-progress check-in, keep quick actions visible while it is the latest message
                        if (message.questionCode === 'Q_WELCOME_BACK' && idx === messages.length - 1) {
                          return !isProcessing;
                        }
                        // Before user replies: show initial "Use Form" button on greeting
                        if (idx === 0) return !hasUserReplied;
                        // Always keep Use Form visible on error messages
                        if (message.isError) return true;
                        // While chatting, hide until chatbot is done
                        return !isProcessing && !isBackgroundProcessing;
                      });

                      const isLatestAssistant = idx === messages.length - 1;
                      const needsFallbackPreviewButton =
                        !isApiLimitMsg &&
                        idx > 0 &&
                        isLatestAssistant &&
                        (isChatbotDone || (isCvComplete && Boolean(resume?.summary?.trim()))) &&
                        !visibleOptions.some((o) => o.action === 'open_preview');
                      const needsFallbackDoneButton =
                        !isApiLimitMsg &&
                        idx > 0 &&
                        isLatestAssistant &&
                        isChatbotDone &&
                        !visibleOptions.some((o) => o.action === 'open_form');

                      const finalOptions = [
                        ...(needsFallbackPreviewButton
                          ? [
                              {
                                id: 'opt-open-preview-done',
                                label: 'Preview & Download',
                                action: 'open_preview' as const,
                                value: 'Open Preview',
                              },
                            ]
                          : []),
                        ...visibleOptions,
                        ...(needsFallbackDoneButton
                          ? [
                              {
                                id: 'opt-open-review-form-done',
                                label: 'Open Form',
                                action: 'open_form' as const,
                                value: 'Open Form',
                              },
                            ]
                          : []),
                      ];

                      if (finalOptions.length === 0) return null;

                      return (
                        <div className="flex flex-wrap gap-2 pt-1 animate-fadeIn">
                          {finalOptions.map((opt) => {
                            const displayLabel =
                              opt.action === 'open_form'
                                ? idx === 0 && !hasUserReplied
                                  ? 'Use Form'
                                  : opt.label || 'Open Form'
                                : opt.action === 'open_preview'
                                ? opt.label || 'Preview & Download'
                                : opt.label;
                            return (
                              <button
                                key={opt.id}
                                type="button"
                                disabled={isProcessing}
                                onClick={() => {
                                  unlockSpanaAudio();
                                  stopSpeaking();
                                  if (opt.action === 'open_preview') {
                                    handleOpenPreview();
                                  } else if (opt.action === 'open_form') {
                                    handleOpenReview();
                                  } else {
                                    onSendMessage(opt.value || opt.label);
                                  }
                                }}
                                className={`px-2 sm:px-3 py-1.5 rounded-md text-[11px] font-bold flex items-center gap-1 transition-all shadow-xs cursor-pointer disabled:opacity-50 whitespace-nowrap ${
                                  opt.action === 'open_form'
                                    ? 'bg-slate-900 hover:bg-slate-800 text-white dark:bg-white dark:text-slate-900'
                                    : 'bg-emerald-600 hover:bg-emerald-700 text-white'
                                }`}
                              >
                                {opt.action === 'open_preview' ? (
                                  <Download className="w-3 h-3" />
                                ) : opt.action === 'open_form' ? (
                                  <Layers className="w-3 h-3" />
                                ) : (
                                  <ArrowRight className="w-3 h-3" />
                                )}
                                <span>{displayLabel}</span>
                              </button>
                            );
                          })}
                        </div>
                      );
                    })()}

                    {/* Diff notice if AI updated CV during this turn */}
                    {message.diffNotice && (
                      <div className="flex items-center justify-between gap-2 px-3 py-1.5 rounded-lg bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200/60 dark:border-emerald-800/60 text-xs text-emerald-800 dark:text-emerald-300 font-medium animate-fadeIn">
                        <div className="flex items-center gap-1.5 min-w-0">
                          <Check className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                          <span className="truncate">{message.diffNotice}</span>
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            onClick={handleOpenReview}
                            className="inline-flex items-center gap-1 px-2 sm:px-3 py-1.5 rounded-md text-[11px] font-bold text-emerald-800 dark:text-emerald-200 bg-white/90 hover:bg-white dark:bg-emerald-900/60 transition-colors cursor-pointer whitespace-nowrap"
                          >
                            <span>View in Form</span>
                          </button>
                          {onUndo && canUndo && (
                            <button
                              type="button"
                              onClick={onUndo}
                              className="inline-flex items-center gap-1 px-2 sm:px-3 py-1.5 rounded-md text-[11px] font-bold text-emerald-800 dark:text-emerald-200 bg-emerald-100 hover:bg-emerald-200 dark:bg-emerald-900/60 transition-colors cursor-pointer shrink-0 whitespace-nowrap"
                              title="Revert this AI change"
                            >
                              <Undo2 className="w-3 h-3" />
                              <span>Undo</span>
                            </button>
                          )}
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              );
            })}

            {/* Live Typing & Synthesizing Indicator */}
            {isProcessing && (
              <div className="flex gap-3 items-start animate-fadeIn">
                <SpanaReactionAvatar state="thinking" size="sm" />
                <div className="px-4 py-3 rounded-2xl rounded-tl-sm bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 shadow-2xs">
                  <div className="flex items-center gap-2">
                    <span className="flex gap-1">
                      <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-bounce" />
                      <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-bounce [animation-delay:0.2s]" />
                      <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-bounce [animation-delay:0.4s]" />
                    </span>
                    <span className="text-xs text-slate-500 dark:text-slate-400 font-medium">
                      Spana is replying...
                    </span>
                  </div>
                </div>
              </div>
            )}

            {/* Real-time Diff Notification if recently updated */}
            {recentDiffNotice && !isProcessing && (
              <div className="p-2.5 px-3 bg-emerald-50/90 dark:bg-emerald-950/40 border border-emerald-200/70 dark:border-emerald-900/60 rounded-xl flex items-center justify-between gap-3 text-xs text-emerald-900 dark:text-emerald-200">
                <div className="flex items-center gap-2 min-w-0">
                  <SpanaReactionAvatar
                    state={/technical difficulties|hiccup|depleted/i.test(recentDiffNotice) ? 'apologetic' : 'saved'}
                    size="xs"
                  />
                  <span className="truncate font-medium">{recentDiffNotice}</span>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={handleOpenReview}
                    className="inline-flex items-center gap-1 px-2 sm:px-3 py-1.5 rounded-md text-[11px] font-bold bg-emerald-600 hover:bg-emerald-700 text-white transition-colors cursor-pointer shadow-2xs whitespace-nowrap"
                  >
                    <span>Check in Form</span>
                  </button>
                  {onUndo && canUndo && (
                    <button
                      type="button"
                      onClick={onUndo}
                      className="inline-flex items-center gap-1 px-2 sm:px-3 py-1.5 rounded-md text-[11px] font-bold bg-white dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 shadow-2xs transition-colors cursor-pointer whitespace-nowrap"
                      title="Revert accidental change"
                    >
                      <Undo2 className="w-3 h-3" />
                      <span>Undo</span>
                    </button>
                  )}
                </div>
              </div>
            )}

            <div ref={messagesEndRef} />
          </div>
        </div>

        {/* Floating Bottom-Right Document Button to Preview Full CV */}
        {onOpenFullPreview && (
          <div className="no-print absolute bottom-3 right-3 sm:bottom-4 sm:right-4 z-20 flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                unlockSpanaAudio();
                stopSpeaking();
                onOpenFullPreview();
              }}
              title="Full-screen preview"
              aria-label="Open full-screen preview"
              className="w-10 h-10 rounded-full bg-white dark:bg-slate-800 hover:bg-emerald-50 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-100 border border-slate-200 dark:border-slate-700 shadow-lg flex items-center justify-center transition-all hover:scale-105 cursor-pointer"
            >
              <FileText className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
            </button>
          </div>
        )}
      </div>

      {/* Input Area - Statically pinned at bottom with thin progress bar on top */}
      <div className="shrink-0 sticky bottom-0 z-20 bg-white dark:bg-slate-900 border-t border-slate-200 dark:border-slate-800 shadow-sm">
        <div
          role="progressbar"
          aria-label={`Progress: ${completionPercentage}%`}
          aria-valuenow={completionPercentage}
          aria-valuemin={0}
          aria-valuemax={100}
          title={`Progress: ${completionPercentage}% complete`}
          className="w-full h-1.5 bg-slate-200/90 dark:bg-slate-800 overflow-hidden"
        >
          <div
            className="h-full bg-emerald-600 dark:bg-emerald-500 transition-all duration-500 ease-out"
            style={{ width: `${Math.max(0, Math.min(100, completionPercentage))}%` }}
          />
        </div>
        <div className="pt-2 px-3 pb-[max(0.375rem,calc(env(safe-area-inset-bottom)*0.5))]">
        <div className="max-w-3xl mx-auto">
            {(isBackgroundProcessing ||
              (failedAnswerCount > 0 && (onTroubleshootAndRecover || onProcessPendingAnswers)) ||
              (pendingAnswerCount > 0 && (onTroubleshootAndRecover || onProcessPendingAnswers))) && (
              <div className="flex items-center justify-end pb-1.5 text-[11px] text-slate-500">
                {isBackgroundProcessing ? (
                  <span className="inline-flex items-center gap-1 text-[11px] font-medium text-emerald-600 dark:text-emerald-400">
                    <RefreshCw className="w-3 h-3 animate-spin" />
                    <span>Saving to Form...</span>
                  </span>
                ) : failedAnswerCount > 0 ? (
                  <button
                    type="button"
                    disabled={isProcessing}
                    onClick={() => {
                      if (onTroubleshootAndRecover) {
                        onTroubleshootAndRecover();
                      } else {
                        onProcessPendingAnswers?.();
                      }
                    }}
                    className="inline-flex items-center gap-1 px-2 sm:px-3 py-1.5 rounded-md bg-rose-50 dark:bg-rose-950/50 text-rose-700 dark:text-rose-300 border border-rose-200 dark:border-rose-800 text-[11px] font-bold hover:bg-rose-100 transition-colors cursor-pointer disabled:opacity-50 whitespace-nowrap"
                    title="Recap chat history, recover unloaded details into your CV, and continue"
                  >
                    <RotateCcw className="w-3 h-3" />
                    <span>Recap & Fix ({failedAnswerCount})</span>
                  </button>
                ) : pendingAnswerCount > 0 ? (
                  <button
                    type="button"
                    disabled={isProcessing}
                    onClick={() => {
                      if (onTroubleshootAndRecover) {
                        onTroubleshootAndRecover();
                      } else {
                        onProcessPendingAnswers?.();
                      }
                    }}
                    className="inline-flex items-center gap-1 px-2 sm:px-3 py-1.5 rounded-md bg-amber-50 dark:bg-amber-950/50 text-amber-700 dark:text-amber-300 border border-amber-200 dark:border-amber-800 text-[11px] font-bold hover:bg-amber-100 transition-colors cursor-pointer disabled:opacity-50 whitespace-nowrap"
                    title="Sync stored replies into your CV now"
                  >
                    <RefreshCw className="w-3 h-3" />
                    <span>Sync {pendingAnswerCount} answer{pendingAnswerCount === 1 ? '' : 's'}</span>
                  </button>
                ) : null}
              </div>
            )}

            {(isListening || isTranscribing || micError) && (
              <div
                className={`mb-2 px-2.5 py-1.5 rounded-lg text-[11px] font-medium flex items-center justify-between gap-2 ${
                  micError
                    ? 'bg-rose-50 dark:bg-rose-950/50 text-rose-700 dark:text-rose-300 border border-rose-200 dark:border-rose-800'
                    : isListening
                      ? 'bg-rose-50 dark:bg-rose-950/40 text-rose-700 dark:text-rose-300 border border-rose-200 dark:border-rose-800'
                      : 'bg-blue-50 dark:bg-blue-950/40 text-blue-700 dark:text-blue-300 border border-blue-200 dark:border-blue-800'
                }`}
              >
                <div className="flex items-center gap-2 min-w-0">
                  <SpanaReactionAvatar
                    state={
                      micError
                        ? /technical difficulties|use the form/i.test(micError)
                          ? 'apologetic'
                          : 'error'
                        : isListening
                          ? 'listening'
                          : 'processing'
                    }
                    size="xs"
                  />
                  <span className="truncate">
                    {micError
                      ? micError
                      : isListening
                        ? 'Listening... tap the mic button again when done speaking.'
                        : 'Transcribing your voice...'}
                  </span>
                </div>
                {micError && (
                  <div className="flex items-center gap-1.5 shrink-0">
                    {/technical difficulties|use the form/i.test(micError) && (
                      <button
                        type="button"
                        onClick={() => {
                          setMicError(null);
                          handleOpenReview();
                        }}
                        className="px-2 py-1 rounded-md bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-bold inline-flex items-center gap-1 shrink-0 cursor-pointer"
                      >
                        <Layers className="w-3 h-3" />
                        <span>Use Form</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setMicError(null)}
                      className="px-2 py-1 rounded-md text-[11px] font-bold uppercase tracking-wide shrink-0 hover:underline cursor-pointer"
                    >
                      Dismiss
                    </button>
                  </div>
                )}
              </div>
            )}

            <form onSubmit={handleSubmit} className="relative flex items-center gap-1.5 sm:gap-2">
              {onUndo && (
                <button
                  type="button"
                  onClick={onUndo}
                  disabled={!canUndo}
                  title="Undo CV edit (Cmd+Z / Ctrl+Z)"
                  aria-label="Undo CV edit"
                  className={`h-[38px] w-[38px] flex items-center justify-center rounded-xl border transition-colors shrink-0 ${
                    canUndo
                      ? 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700 hover:bg-slate-200 dark:hover:bg-slate-700 cursor-pointer'
                      : 'bg-slate-50/50 dark:bg-slate-900/40 text-slate-400 dark:text-slate-600 border-slate-200/60 dark:border-slate-800 cursor-not-allowed opacity-40'
                  }`}
                >
                  <Undo2 className="w-4 h-4" />
                </button>
              )}

              {onRedo && (
                <button
                  type="button"
                  onClick={onRedo}
                  disabled={!canRedo}
                  title="Redo CV edit (Cmd+Shift+Z / Ctrl+Y)"
                  aria-label="Redo CV edit"
                  className={`h-[38px] w-[38px] flex items-center justify-center rounded-xl border transition-colors shrink-0 ${
                    canRedo
                      ? 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700 hover:bg-slate-200 dark:hover:bg-slate-700 cursor-pointer'
                      : 'bg-slate-50/50 dark:bg-slate-900/40 text-slate-400 dark:text-slate-600 border-slate-200/60 dark:border-slate-800 cursor-not-allowed opacity-40'
                  }`}
                >
                  <Redo2 className="w-4 h-4" />
                </button>
              )}

              <div className="flex-1 min-w-0 relative">
                <textarea
                  ref={inputRef}
                  rows={1}
                  value={inputText}
                  onChange={(e) => setInputText(e.target.value)}
                  onKeyDown={handleKeyDown}
                  placeholder={isListening ? 'Listening...' : isTranscribing ? 'Transcribing...' : 'Type your reply'}
                  disabled={isProcessing || isTranscribing}
                  className="block w-full h-[38px] min-h-[38px] resize-none text-base md:text-sm leading-[22px] px-3.5 py-[7px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/80 text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-slate-900 dark:focus:ring-white transition-all disabled:opacity-50"
                />
              </div>

              <button
                type="button"
                data-voice-toggle="true"
                onClick={() => {
                  const next = !voiceEnabled;
                  setVoiceEnabled(next);
                  if (next) {
                    unlockSpanaAudio();
                    const latestAssistant = [...messages].reverse().find((m) => m.sender === 'assistant' && m.text);
                    if (latestAssistant) {
                      void speakMessageRef.current(latestAssistant.id, latestAssistant.text, {
                        toggleIfActive: false,
                        queueIfBusy: false,
                        userTriggered: true,
                      });
                    }
                  }
                }}
                title={voiceEnabled ? 'Spana voice replies are ON (click to mute)' : 'Spana voice replies are OFF (click to enable)'}
                aria-label={voiceEnabled ? 'Mute Spana voice' : 'Unmute Spana voice'}
                className={`h-[38px] w-[38px] flex items-center justify-center rounded-xl border transition-colors shrink-0 cursor-pointer ${
                  voiceEnabled
                    ? 'bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800 hover:bg-emerald-100 dark:hover:bg-emerald-900/60'
                    : 'bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400 border-slate-200 dark:border-slate-700 hover:bg-slate-200 dark:hover:bg-slate-700'
                }`}
              >
                {voiceEnabled ? <Volume2 className="w-4 h-4" /> : <VolumeX className="w-4 h-4" />}
              </button>

              <button
                type="button"
                onClick={() => void toggleSpeechRecognition()}
                disabled={isProcessing || isTranscribing}
                title={
                  isListening
                    ? 'Stop recording & transcribe'
                    : isTranscribing
                      ? 'Transcribing...'
                      : micPermissionState === 'granted'
                        ? 'Speak with microphone (permission remembered)'
                        : micPermissionState === 'denied'
                          ? 'Microphone permission blocked — click to retry'
                          : 'Speak with microphone'
                }
                aria-label={isListening ? 'Stop recording' : 'Speak with microphone'}
                className={`relative h-[38px] w-[38px] flex items-center justify-center rounded-xl border transition-colors shrink-0 cursor-pointer disabled:opacity-50 ${
                  isListening
                    ? 'bg-rose-50 text-rose-600 border-rose-300 dark:bg-rose-950 dark:border-rose-800 animate-pulse'
                    : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:bg-slate-200 dark:hover:bg-slate-700'
                }`}
              >
                {isTranscribing ? (
                  <RefreshCw className="w-4 h-4 animate-spin" />
                ) : isListening ? (
                  <MicOff className="w-4 h-4" />
                ) : (
                  <Mic className="w-4 h-4" />
                )}
                {!isListening && !isTranscribing && micPermissionState === 'granted' && (
                  <span
                    className="absolute -top-0.5 -right-0.5 w-2 h-2 rounded-full bg-emerald-500 ring-2 ring-white dark:ring-slate-900"
                    aria-hidden="true"
                  />
                )}
              </button>

              <button
                type="submit"
                disabled={!inputText.trim() || isProcessing || isTranscribing}
                aria-label="Send message"
                className="h-[38px] w-[38px] flex items-center justify-center rounded-xl border border-transparent bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 hover:bg-slate-800 dark:hover:bg-slate-200 transition-colors disabled:opacity-40 disabled:hover:bg-slate-900 shrink-0 shadow-xs cursor-pointer"
              >
                {isProcessing ? <RefreshCw className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
              </button>
            </form>
        </div>
        </div>
      </div>
    </div>
  );
};
