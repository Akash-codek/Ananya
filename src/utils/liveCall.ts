import type { AanyaMood } from '../types';

export interface LiveCallStartConfig {
  sessionId?: string;
  mood: AanyaMood;
  userName: string;
  memories: string[];
  recentMessages: Array<{ sender: 'user' | 'aanya'; text: string }>;
  micMuted: boolean;
  speakerMuted: boolean;
  silenceDurationMs?: number;
}

export interface LiveCallCallbacks {
  onReady: () => void;
  onSpeakingChange: (speaking: boolean) => void;
  onMicLevel?: (level: number) => void;
  onInputTranscript: (chunk: string) => void;
  onOutputTranscript: (chunk: string) => void;
  onTurnComplete: () => void;
  onInterrupted: () => void;
  onFallback: (reason: string) => void;
  onClosed: () => void;
}

const TARGET_INPUT_RATE = 16000;
const OUTPUT_SAMPLE_RATE = 24000;
const CONNECT_TIMEOUT_MS = 7000;

function downsampleTo16k(input: Float32Array, inputRate: number): Float32Array {
  if (inputRate === TARGET_INPUT_RATE || inputRate <= 0) return input;
  const ratio = inputRate / TARGET_INPUT_RATE;
  const outputLength = Math.floor(input.length / ratio);
  const result = new Float32Array(outputLength);
  for (let i = 0; i < outputLength; i += 1) {
    const start = Math.floor(i * ratio);
    const end = Math.min(input.length, Math.floor((i + 1) * ratio));
    let sum = 0;
    let count = 0;
    for (let j = start; j < end; j += 1) {
      sum += input[j];
      count += 1;
    }
    result[i] = count > 0 ? sum / count : input[start] || 0;
  }
  return result;
}

function float32ToPcm16Base64(samples: Float32Array): string {
  const bytes = new Uint8Array(samples.length * 2);
  const view = new DataView(bytes.buffer);
  for (let i = 0; i < samples.length; i += 1) {
    const clamped = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(i * 2, clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff, true);
  }
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

function base64Pcm16ToFloat32(base64: string): Float32Array {
  const binary = atob(base64);
  const len = binary.length - (binary.length % 2);
  const sampleCount = len / 2;
  const out = new Float32Array(sampleCount);
  for (let i = 0; i < sampleCount; i += 1) {
    const lo = binary.charCodeAt(i * 2);
    const hi = binary.charCodeAt(i * 2 + 1);
    let val = (hi << 8) | lo;
    if (val >= 0x8000) val -= 0x10000;
    out[i] = val / 32768;
  }
  return out;
}

export class LiveCallClient {
  private ws: WebSocket | null = null;
  private inputCtx: AudioContext | null = null;
  private outputCtx: AudioContext | null = null;
  private gainNode: GainNode | null = null;
  private mediaStream: MediaStream | null = null;
  private sourceNode: MediaStreamAudioSourceNode | null = null;
  private highpassNode: BiquadFilterNode | null = null;
  private compressorNode: DynamicsCompressorNode | null = null;
  private processorNode: ScriptProcessorNode | null = null;
  private lastLevelSentAt = 0;
  private activeSources = new Set<AudioBufferSourceNode>();
  private nextStartTime = 0;
  private connectTimer: number | null = null;
  private speaking = false;
  private micMuted = false;
  private speakerMuted = false;
  private closed = false;
  private ready = false;
  private callbacks: LiveCallCallbacks;

  constructor(callbacks: LiveCallCallbacks) {
    this.callbacks = callbacks;
  }

  async start(config: LiveCallStartConfig): Promise<void> {
    if (this.closed) return;
    this.micMuted = config.micMuted;
    this.speakerMuted = config.speakerMuted;

    // 1) Prepare output audio context synchronously inside user call activation flow
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx || typeof WebSocket === 'undefined') {
      this.triggerFallback('unsupported');
      return;
    }

    try {
      this.outputCtx = new AudioCtx({ sampleRate: OUTPUT_SAMPLE_RATE });
    } catch {
      try {
        this.outputCtx = new AudioCtx();
      } catch {
        this.triggerFallback('audio-output-failed');
        return;
      }
    }

    if (this.outputCtx.state === 'suspended') {
      this.outputCtx.resume().catch(() => {
        // Ignore resume rejection; browser may unlock on first gesture
      });
    }
    this.gainNode = this.outputCtx.createGain();
    this.gainNode.gain.value = this.speakerMuted ? 0 : 1;
    this.gainNode.connect(this.outputCtx.destination);
    this.nextStartTime = this.outputCtx.currentTime;

    // 2) Open WebSocket to /live
    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const wsUrl = `${protocol}//${window.location.host}/live`;
    let socket: WebSocket;
    try {
      socket = new WebSocket(wsUrl);
    } catch {
      this.triggerFallback('ws-init-failed');
      return;
    }
    this.ws = socket;

    this.connectTimer = window.setTimeout(() => {
      if (!this.ready && !this.closed) {
        this.triggerFallback('timeout');
      }
    }, CONNECT_TIMEOUT_MS);

    socket.onopen = () => {
      if (this.closed || this.ws !== socket) return;
      const now = new Date();
      const timeZone =
        typeof Intl !== 'undefined'
          ? Intl.DateTimeFormat().resolvedOptions().timeZone
          : undefined;
      try {
        socket.send(
          JSON.stringify({
            type: 'start',
            sessionId: config.sessionId || undefined,
            mood: config.mood,
            userName: config.userName,
            memories: config.memories,
            recentMessages: config.recentMessages,
            silenceDurationMs: config.silenceDurationMs ?? 1200,
            localHour: now.getHours(),
            localTime: now.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }),
            localDate: now.toLocaleDateString([], {
              weekday: 'long',
              month: 'long',
              day: 'numeric',
            }),
            timeZone,
          })
        );
      } catch {
        this.triggerFallback('ws-send-failed');
      }
    };

    socket.onmessage = (event) => {
      if (this.closed) return;
      let msg: {
        type?: string;
        data?: string;
        sampleRate?: number;
        text?: string;
        reason?: string;
      };
      try {
        msg = JSON.parse(String(event.data));
      } catch {
        return;
      }

      if (msg.type === 'ready') {
        this.ready = true;
        if (this.connectTimer !== null) {
          window.clearTimeout(this.connectTimer);
          this.connectTimer = null;
        }
        this.callbacks.onReady();
        void this.startMicrophone();
        return;
      }

      if (msg.type === 'audio' && msg.data) {
        this.scheduleAudioChunk(msg.data, msg.sampleRate || OUTPUT_SAMPLE_RATE);
        return;
      }

      if (msg.type === 'inputTranscript' && msg.text) {
        this.callbacks.onInputTranscript(msg.text);
        return;
      }

      if (msg.type === 'outputTranscript' && msg.text) {
        this.callbacks.onOutputTranscript(msg.text);
        return;
      }

      if (msg.type === 'interrupted') {
        this.stopPlaybackQueue();
        this.callbacks.onInterrupted();
        return;
      }

      if (msg.type === 'turnComplete') {
        this.callbacks.onTurnComplete();
        return;
      }

      if (msg.type === 'fallback') {
        this.triggerFallback(msg.reason || 'live-unavailable');
        return;
      }

      if (msg.type === 'closed') {
        if (!this.ready) {
          this.triggerFallback('closed-early');
        } else {
          this.close();
          this.callbacks.onClosed();
        }
      }
    };

    socket.onerror = () => {
      if (!this.ready) {
        this.triggerFallback('ws-error');
      }
    };

    socket.onclose = () => {
      if (this.closed) return;
      if (!this.ready) {
        this.triggerFallback('ws-closed-early');
      } else {
        this.close();
        this.callbacks.onClosed();
      }
    };
  }

  private async startMicrophone(): Promise<void> {
    if (this.closed || !navigator.mediaDevices?.getUserMedia) return;
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
          channelCount: 1,
        },
      });
    } catch {
      // User can still use the in-call Type box seamlessly even if mic permission is blocked
      return;
    }

    if (this.closed) {
      stream.getTracks().forEach((t) => t.stop());
      return;
    }
    this.mediaStream = stream;

    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;

    try {
      this.inputCtx = new AudioCtx({ sampleRate: TARGET_INPUT_RATE });
    } catch {
      try {
        this.inputCtx = new AudioCtx();
      } catch {
        return;
      }
    }

    if (this.inputCtx.state === 'suspended') {
      this.inputCtx.resume().catch(() => {
        // Ignore resume failure
      });
    }

    const source = this.inputCtx.createMediaStreamSource(stream);

    // Trim low fan/AC/breathing rumble (< 85 Hz) so speech stands out cleanly
    const highpass = this.inputCtx.createBiquadFilter();
    highpass.type = 'highpass';
    highpass.frequency.value = 85;
    highpass.Q.value = 0.7;

    // Gentle compressor lifts soft/whispered speech (Chupke mode) without clipping loud words
    const compressor = this.inputCtx.createDynamicsCompressor();
    compressor.threshold.value = -28;
    compressor.knee.value = 18;
    compressor.ratio.value = 3;
    compressor.attack.value = 0.005;
    compressor.release.value = 0.12;

    const processor = this.inputCtx.createScriptProcessor(2048, 1, 1);
    const actualRate = this.inputCtx.sampleRate;

    // Route through a silent gain node so script processor runs without local mic feedback
    const silentGain = this.inputCtx.createGain();
    silentGain.gain.value = 0;

    processor.onaudioprocess = (event) => {
      if (this.closed || !this.ready || this.micMuted) return;
      const socket = this.ws;
      if (!socket || socket.readyState !== WebSocket.OPEN) return;
      const rawChannel = event.inputBuffer.getChannelData(0);

      // Compute lightweight throttled mic volume (0..1) for live visual feedback
      if (this.callbacks.onMicLevel) {
        const now = performance.now();
        if (now - this.lastLevelSentAt >= 85) {
          this.lastLevelSentAt = now;
          let sumSq = 0;
          for (let i = 0; i < rawChannel.length; i += 4) {
            const s = rawChannel[i];
            sumSq += s * s;
          }
          const rms = Math.sqrt(sumSq / Math.max(1, rawChannel.length / 4));
          const level = Math.min(1, rms * 6.5);
          this.callbacks.onMicLevel(level);
        }
      }

      const resampled = downsampleTo16k(rawChannel, actualRate);
      if (resampled.length === 0) return;
      try {
        socket.send(
          JSON.stringify({
            type: 'audio',
            data: float32ToPcm16Base64(resampled),
          })
        );
      } catch {
        // Ignore send errors
      }
    };

    source.connect(highpass);
    highpass.connect(compressor);
    compressor.connect(processor);
    processor.connect(silentGain);
    silentGain.connect(this.inputCtx.destination);
    this.sourceNode = source;
    this.highpassNode = highpass;
    this.compressorNode = compressor;
    this.processorNode = processor;
  }

  private scheduleAudioChunk(base64: string, sampleRate: number): void {
    const ctx = this.outputCtx;
    const targetNode = this.gainNode;
    if (!ctx || !targetNode || this.closed) return;

    if (ctx.state === 'suspended') {
      ctx.resume().catch(() => {
        // Ignore
      });
    }

    const samples = base64Pcm16ToFloat32(base64);
    if (samples.length === 0) return;

    const buffer = ctx.createBuffer(1, samples.length, sampleRate || OUTPUT_SAMPLE_RATE);
    buffer.getChannelData(0).set(samples);

    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.connect(targetNode);

    const now = ctx.currentTime;
    const startAt = Math.max(now + 0.02, this.nextStartTime);
    this.nextStartTime = startAt + buffer.duration;

    this.activeSources.add(source);
    if (!this.speaking) {
      this.speaking = true;
      this.callbacks.onSpeakingChange(true);
    }

    source.onended = () => {
      this.activeSources.delete(source);
      if (this.activeSources.size === 0 && this.speaking && !this.closed) {
        this.speaking = false;
        this.callbacks.onSpeakingChange(false);
      }
    };

    try {
      source.start(startAt);
    } catch {
      this.activeSources.delete(source);
    }
  }

  stopPlaybackQueue(): void {
    for (const source of this.activeSources) {
      try {
        source.onended = null;
        source.stop();
      } catch {
        // Ignore already stopped sources
      }
    }
    this.activeSources.clear();
    if (this.outputCtx) {
      this.nextStartTime = this.outputCtx.currentTime;
    }
    if (this.speaking) {
      this.speaking = false;
      this.callbacks.onSpeakingChange(false);
    }
  }

  setMicMuted(muted: boolean): void {
    this.micMuted = muted;
  }

  setSpeakerMuted(muted: boolean): void {
    this.speakerMuted = muted;
    if (this.gainNode) {
      this.gainNode.gain.value = muted ? 0 : 1;
    }
  }

  setMood(mood: AanyaMood): void {
    if (this.closed || !this.ready || this.ws?.readyState !== WebSocket.OPEN) return;
    try {
      this.ws.send(JSON.stringify({ type: 'mood', mood }));
    } catch {
      // Ignore send errors
    }
  }

  sendText(text: string): void {
    const cleaned = text.trim();
    if (!cleaned || this.closed || !this.ready || this.ws?.readyState !== WebSocket.OPEN) return;
    this.stopPlaybackQueue();
    try {
      this.ws.send(JSON.stringify({ type: 'text', text: cleaned }));
    } catch {
      // Ignore send errors
    }
  }

  private triggerFallback(reason: string): void {
    if (this.closed) return;
    this.close();
    this.callbacks.onFallback(reason);
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;

    if (this.connectTimer !== null) {
      window.clearTimeout(this.connectTimer);
      this.connectTimer = null;
    }

    this.stopPlaybackQueue();

    if (this.processorNode) {
      this.processorNode.onaudioprocess = null;
      try {
        this.processorNode.disconnect();
      } catch {
        // Ignore
      }
      this.processorNode = null;
    }
    if (this.compressorNode) {
      try {
        this.compressorNode.disconnect();
      } catch {
        // Ignore
      }
      this.compressorNode = null;
    }
    if (this.highpassNode) {
      try {
        this.highpassNode.disconnect();
      } catch {
        // Ignore
      }
      this.highpassNode = null;
    }
    if (this.sourceNode) {
      try {
        this.sourceNode.disconnect();
      } catch {
        // Ignore
      }
      this.sourceNode = null;
    }
    if (this.mediaStream) {
      this.mediaStream.getTracks().forEach((t) => {
        try {
          t.stop();
        } catch {
          // Ignore
        }
      });
      this.mediaStream = null;
    }
    if (this.inputCtx) {
      this.inputCtx.close().catch(() => {
        // Ignore
      });
      this.inputCtx = null;
    }
    if (this.outputCtx) {
      this.outputCtx.close().catch(() => {
        // Ignore
      });
      this.outputCtx = null;
    }
    this.gainNode = null;

    if (this.ws) {
      const sock = this.ws;
      this.ws = null;
      sock.onopen = null;
      sock.onmessage = null;
      sock.onerror = null;
      sock.onclose = null;
      if (sock.readyState === WebSocket.OPEN) {
        try {
          sock.send(JSON.stringify({ type: 'stop' }));
        } catch {
          // Ignore
        }
      }
      try {
        sock.close();
      } catch {
        // Ignore
      }
    }
  }
}
