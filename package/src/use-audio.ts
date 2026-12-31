import { useCallback, useEffect, useRef, useState } from 'react';
import {
  getActiveCaptionTrack,
  getCaptionTracks,
  isCaptionsActive,
  pickCaptionTrack,
  readActiveCueText,
  selectCaptionTrack,
} from './captions';

export interface UseAudioOptions {
  src?: string;
  autoPlay?: boolean;
  muted?: boolean;
  loop?: boolean;
  playbackRate?: number;
  volume?: number;
  playing?: boolean;
  onPlayChange?: (playing: boolean) => void;
  currentTime?: number;
  onCurrentTimeChange?: (currentTime: number) => void;
  onVolumeChange?: (volume: number) => void;
  onPlaybackRateChange?: (rate: number) => void;
  onEnded?: () => void;
  onError?: (error: MediaError | null) => void;
  onDurationChange?: (duration: number) => void;
  /** Number of samples to compute for the waveform peaks (default: 512). Set to 0 to disable peaks computation. */
  waveformSamples?: number;
  /** FFT size for the spectrum analyser (default: 256, must be a power of two between 32 and 32768). */
  fftSize?: number;
  /** When true, skip Web Audio API initialisation entirely (peaks + spectrum disabled). */
  disableWebAudio?: boolean;
}

export interface UseAudioReturn {
  audioRef: React.RefObject<HTMLAudioElement | null>;
  playing: boolean;
  paused: boolean;
  ended: boolean;
  currentTime: number;
  duration: number;
  buffered: number;
  volume: number;
  muted: boolean;
  playbackRate: number;
  isLoading: boolean;
  error: MediaError | null;
  canPlay: boolean;
  /** The URL the browser actually loaded — populated after `loadedmetadata`. With
   * multiple `<source>` children this is the entry the browser picked. */
  currentSrc: string | null;
  /** Downsampled waveform peaks in [0..1]. Null until decoded or when disabled/CORS-blocked. */
  peaks: Float32Array | null;
  peaksLoading: boolean;
  peaksError: Error | null;
  /** AnalyserNode for live spectrum visualisation. Null until the user starts playback at least once. */
  analyser: AnalyserNode | null;
  audioContext: AudioContext | null;
  play: () => Promise<void>;
  pause: () => void;
  toggle: () => void;
  seek: (time: number) => void;
  seekBy: (delta: number) => void;
  setVolume: (volume: number) => void;
  mute: () => void;
  unmute: () => void;
  toggleMute: () => void;
  setPlaybackRate: (rate: number) => void;
  /** True once the element has at least one `captions` or `subtitles` text track. */
  hasCaptions: boolean;
  /** Whether cue text is currently being surfaced. */
  captionsEnabled: boolean;
  /**
   * Text of the cue(s) active at `currentTime`, or `null` when there is none.
   *
   * An `<audio>` element has no visual surface, so **no browser renders cue text for it** — this
   * value is what makes captions possible at all. `Audio.Captions` renders it; a headless consumer
   * has to render it somewhere too, or the tracks stay inaudible and invisible.
   */
  activeCueText: string | null;
  /**
   * Turns on one caption track: the one last read, else the `default` one, else the first. Like
   * `disableCaptions` and `toggleCaptions` it is the listener's choice, and it lasts: tracks that
   * arrive later start the same way, in the same language when they have it.
   */
  enableCaptions: () => void;
  disableCaptions: () => void;
  toggleCaptions: () => void;
}

function downsamplePeaks(buffer: AudioBuffer, samples: number): Float32Array {
  const channel = buffer.getChannelData(0);
  const blockSize = Math.floor(channel.length / samples);
  const peaks = new Float32Array(samples);
  for (let i = 0; i < samples; i += 1) {
    const start = i * blockSize;
    let max = 0;
    for (let j = 0; j < blockSize; j += 1) {
      const value = Math.abs(channel[start + j] ?? 0);
      if (value > max) {
        max = value;
      }
    }
    peaks[i] = max;
  }
  return peaks;
}

/**
 * True when the element plays a file from another origin without asking for CORS. The browser plays
 * it, but a `MediaElementAudioSourceNode` made from it outputs silence, and an element never leaves
 * the graph it was put in.
 */
function isOpaqueSource(audio: HTMLAudioElement): boolean {
  if (audio.hasAttribute('crossorigin')) {
    return false;
  }
  try {
    const { protocol, origin } = new URL(audio.currentSrc || audio.src, window.location.href);
    return /^https?:$/.test(protocol) && origin !== window.location.origin;
  } catch {
    return false;
  }
}

interface CaptionsChoice {
  on: boolean;
  /** The track the listener last read. It may be gone by now. */
  lastRead?: TextTrack;
  /** The track the player turned on for them, which may be in another language. */
  applied?: TextTrack;
}

/** The tracks that were `default` until `applyCaptionsChoice` took the attribute away. */
const formerDefaults = new WeakSet<TextTrack>();

function isDefaultTrack(audio: HTMLAudioElement, track: TextTrack): boolean {
  return (
    formerDefaults.has(track) ||
    Array.from(audio.querySelectorAll('track')).some(
      (element) => element.track === track && element.default
    )
  );
}

/**
 * Chromium and Safari turn a `default` track on by themselves when it arrives, and Safari does it
 * again at the first play, whatever the listener had chosen. With no `default` left they do not,
 * unless the browser itself is set to always show captions: that still wins.
 */
function applyCaptionsChoice(audio: HTMLAudioElement, choice: CaptionsChoice) {
  const tracks = getCaptionTracks<TextTrack>(audio.textTracks);
  audio.querySelectorAll('track').forEach((element) => {
    if (element.default && tracks.includes(element.track)) {
      formerDefaults.add(element.track);
      element.default = false;
    }
  });
  choice.applied = choice.on
    ? pickCaptionTrack(tracks, choice.lastRead, (track) => isDefaultTrack(audio, track))
    : undefined;
  choice.lastRead ??= choice.applied;
  selectCaptionTrack(tracks, choice.applied);
}

export function useAudio(options: UseAudioOptions = {}): UseAudioReturn {
  const audioRef = useRef<HTMLAudioElement | null>(null);

  const [playing, setPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [buffered, setBuffered] = useState(0);
  const [volumeState, setVolumeState] = useState(options.volume ?? 1);
  const [mutedState, setMutedState] = useState(options.muted ?? false);
  const [playbackRateState, setPlaybackRateState] = useState(options.playbackRate ?? 1);
  const [ended, setEnded] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<MediaError | null>(null);
  const [canPlay, setCanPlay] = useState(false);

  const [peaks, setPeaks] = useState<Float32Array | null>(null);
  const [peaksLoading, setPeaksLoading] = useState(false);
  const [peaksError, setPeaksError] = useState<Error | null>(null);
  const [analyser, setAnalyser] = useState<AnalyserNode | null>(null);
  const [audioContext, setAudioContext] = useState<AudioContext | null>(null);
  // Tracks the URL the browser actually loaded — works for single `src` AND for
  // `<source>` children where the browser picks one at load time.
  const [currentSrc, setCurrentSrc] = useState<string | null>(null);

  const [hasCaptions, setHasCaptions] = useState(false);
  const [captionsEnabled, setCaptionsEnabled] = useState(false);
  const [activeCueText, setActiveCueText] = useState<string | null>(null);
  const captionsChoiceRef = useRef<CaptionsChoice | null>(null);
  const cueTracksRef = useRef<TextTrack[]>([]);

  const optionsRef = useRef(options);
  optionsRef.current = options;

  const audioGraphRef = useRef<{
    ctx: AudioContext;
    source: MediaElementAudioSourceNode;
    analyser: AnalyserNode;
  } | null>(null);

  useEffect(() => {
    const v = audioRef.current;
    if (!v) {
      return;
    }

    const onPlay = () => {
      setPlaying(true);
      setEnded(false);
      optionsRef.current.onPlayChange?.(true);
    };
    const onPause = () => {
      setPlaying(false);
      optionsRef.current.onPlayChange?.(false);
    };
    const onEnded = () => {
      setEnded(true);
      setPlaying(false);
      optionsRef.current.onEnded?.();
    };
    const onTimeUpdate = () => {
      setCurrentTime(v.currentTime);
      optionsRef.current.onCurrentTimeChange?.(v.currentTime);
    };
    const onDurationChange = () => {
      const d = v.duration || 0;
      setDuration(d);
      // currentSrc is populated by the time loadedmetadata fires (which also
      // fires durationchange). Capture it for the peaks-decoder effect below.
      // setState is a no-op if the value is unchanged.
      if (v.currentSrc) {
        setCurrentSrc(v.currentSrc);
      }
      optionsRef.current.onDurationChange?.(d);
    };
    const onVolumeChange = () => {
      setVolumeState(v.volume);
      setMutedState(v.muted);
      optionsRef.current.onVolumeChange?.(v.volume);
    };
    const onRateChange = () => {
      setPlaybackRateState(v.playbackRate);
      optionsRef.current.onPlaybackRateChange?.(v.playbackRate);
    };
    const onWaiting = () => setIsLoading(true);
    const onPlaying = () => setIsLoading(false);
    const onCanPlay = () => {
      setCanPlay(true);
      setIsLoading(false);
    };
    const onProgress = () => {
      if (v.buffered.length > 0) {
        setBuffered(v.buffered.end(v.buffered.length - 1));
      }
    };
    const onErrorEvent = () => {
      setError(v.error);
      setIsLoading(false);
      optionsRef.current.onError?.(v.error);
    };

    v.addEventListener('play', onPlay);
    v.addEventListener('pause', onPause);
    v.addEventListener('ended', onEnded);
    v.addEventListener('timeupdate', onTimeUpdate);
    v.addEventListener('durationchange', onDurationChange);
    v.addEventListener('loadedmetadata', onDurationChange);
    v.addEventListener('volumechange', onVolumeChange);
    v.addEventListener('ratechange', onRateChange);
    v.addEventListener('waiting', onWaiting);
    v.addEventListener('playing', onPlaying);
    v.addEventListener('canplay', onCanPlay);
    v.addEventListener('progress', onProgress);
    v.addEventListener('error', onErrorEvent);

    if (Number.isFinite(v.duration) && v.duration > 0) {
      setDuration(v.duration);
    }
    if (v.currentTime > 0) {
      setCurrentTime(v.currentTime);
    }
    if (v.volume !== 1 || v.muted) {
      setVolumeState(v.volume);
      setMutedState(v.muted);
    }
    if (v.playbackRate !== 1) {
      setPlaybackRateState(v.playbackRate);
    }
    if (!v.paused) {
      setPlaying(true);
    }
    if (v.readyState >= 3) {
      setCanPlay(true);
    }
    if (v.buffered.length > 0) {
      setBuffered(v.buffered.end(v.buffered.length - 1));
    }

    return () => {
      v.removeEventListener('play', onPlay);
      v.removeEventListener('pause', onPause);
      v.removeEventListener('ended', onEnded);
      v.removeEventListener('timeupdate', onTimeUpdate);
      v.removeEventListener('durationchange', onDurationChange);
      v.removeEventListener('loadedmetadata', onDurationChange);
      v.removeEventListener('volumechange', onVolumeChange);
      v.removeEventListener('ratechange', onRateChange);
      v.removeEventListener('waiting', onWaiting);
      v.removeEventListener('playing', onPlaying);
      v.removeEventListener('canplay', onCanPlay);
      v.removeEventListener('progress', onProgress);
      v.removeEventListener('error', onErrorEvent);
    };
  }, []);

  // Controlled prop sync
  useEffect(() => {
    if (options.playing === undefined) {
      return;
    }
    const v = audioRef.current;
    if (!v) {
      return;
    }
    if (options.playing && v.paused) {
      v.play().catch(() => {});
    } else if (!options.playing && !v.paused) {
      v.pause();
    }
  }, [options.playing]);

  useEffect(() => {
    if (options.currentTime === undefined) {
      return;
    }
    const v = audioRef.current;
    if (!v) {
      return;
    }
    if (Math.abs(v.currentTime - options.currentTime) > 0.5) {
      v.currentTime = options.currentTime;
    }
  }, [options.currentTime]);

  useEffect(() => {
    if (options.volume === undefined) {
      return;
    }
    const v = audioRef.current;
    if (!v) {
      return;
    }
    if (Math.abs(v.volume - options.volume) > 0.01) {
      v.volume = Math.max(0, Math.min(1, options.volume));
    }
  }, [options.volume]);

  useEffect(() => {
    if (options.playbackRate === undefined) {
      return;
    }
    const v = audioRef.current;
    if (!v) {
      return;
    }
    if (v.playbackRate !== options.playbackRate) {
      v.playbackRate = options.playbackRate;
    }
  }, [options.playbackRate]);

  // Web Audio: decode peaks once a source URL is known. Prefer `currentSrc` (the
  // URL the browser actually loaded — works for both single `src` and `<source>`
  // children) and fall back to the user-provided `options.src` so we don't have
  // to wait for `loadedmetadata` in the common single-src case.
  useEffect(() => {
    if (options.disableWebAudio) {
      return;
    }
    const url = currentSrc || options.src;
    if (!url) {
      return;
    }
    if (typeof window === 'undefined') {
      return;
    }
    const AudioContextCtor =
      window.AudioContext ||
      (window as typeof window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioContextCtor) {
      return;
    }

    const samples = options.waveformSamples ?? 512;
    if (samples <= 0) {
      return;
    }

    let cancelled = false;
    setPeaks(null);
    setPeaksError(null);
    setPeaksLoading(true);

    const tempCtx = new AudioContextCtor();
    fetch(url)
      .then((response) => {
        if (!response.ok) {
          throw new Error(`Failed to fetch audio: HTTP ${response.status}`);
        }
        return response.arrayBuffer();
      })
      .then((buffer) => tempCtx.decodeAudioData(buffer.slice(0)))
      .then((audioBuffer) => {
        if (cancelled) {
          return;
        }
        setPeaks(downsamplePeaks(audioBuffer, samples));
        setPeaksLoading(false);
      })
      .catch((err) => {
        if (cancelled) {
          return;
        }
        setPeaksError(err instanceof Error ? err : new Error(String(err)));
        setPeaksLoading(false);
      })
      .finally(() => {
        tempCtx.close().catch(() => {});
      });

    return () => {
      cancelled = true;
    };
  }, [currentSrc, options.src, options.disableWebAudio, options.waveformSamples]);

  // Web Audio: lazy-init AudioContext + AnalyserNode for live spectrum on first play
  const ensureAudioGraph = useCallback(() => {
    // Reuse existing graph only if still usable. A previously-closed context
    // (e.g. after StrictMode double-mount cleanup) cannot be resumed and will
    // throw on resume / connect — drop it and let the rebuild below run.
    if (audioGraphRef.current && audioGraphRef.current.ctx.state !== 'closed') {
      return audioGraphRef.current;
    }
    audioGraphRef.current = null;
    if (optionsRef.current.disableWebAudio) {
      return null;
    }
    if (typeof window === 'undefined') {
      return null;
    }
    const v = audioRef.current;
    if (!v || isOpaqueSource(v)) {
      return null;
    }
    const AudioContextCtor =
      window.AudioContext ||
      (window as typeof window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioContextCtor) {
      return null;
    }
    try {
      const ctx = new AudioContextCtor();
      const source = ctx.createMediaElementSource(v);
      const analyserNode = ctx.createAnalyser();
      analyserNode.fftSize = optionsRef.current.fftSize ?? 256;
      source.connect(analyserNode);
      analyserNode.connect(ctx.destination);
      audioGraphRef.current = { ctx, source, analyser: analyserNode };
      setAudioContext(ctx);
      setAnalyser(analyserNode);
      return audioGraphRef.current;
    } catch {
      return null;
    }
  }, []);

  useEffect(() => {
    return () => {
      audioGraphRef.current?.ctx.close().catch(() => {});
      audioGraphRef.current = null;
    };
  }, []);

  const play = useCallback(async () => {
    const v = audioRef.current;
    if (!v) {
      return;
    }
    const graph = ensureAudioGraph();
    // Only resume if the context is suspended. A closed context cannot be
    // resumed and will throw — leave the <audio> element to play without
    // Web Audio routing in that case.
    // Not awaited: Firefox and Safari open the context suspended, and a `pause()` that came during the
    // wait was undone by the `play()` after it.
    if (graph && graph.ctx.state === 'suspended') {
      graph.ctx.resume().catch(() => {});
    }
    try {
      await v.play();
    } catch {
      // autoplay blocked or similar — surface via error event
    }
  }, [ensureAudioGraph]);

  const pause = useCallback(() => {
    audioRef.current?.pause();
  }, []);

  const toggle = useCallback(() => {
    const v = audioRef.current;
    if (!v) {
      return;
    }
    const graph = ensureAudioGraph();
    if (graph && graph.ctx.state === 'suspended') {
      graph.ctx.resume().catch(() => {});
    }
    if (v.paused) {
      v.play().catch(() => {});
    } else {
      v.pause();
    }
  }, [ensureAudioGraph]);

  const seek = useCallback((time: number) => {
    const v = audioRef.current;
    if (!v) {
      return;
    }
    const max = Number.isFinite(v.duration) ? v.duration : Infinity;
    v.currentTime = Math.max(0, Math.min(time, max));
  }, []);

  const seekBy = useCallback((delta: number) => {
    const v = audioRef.current;
    if (!v) {
      return;
    }
    const max = Number.isFinite(v.duration) ? v.duration : Infinity;
    v.currentTime = Math.max(0, Math.min(v.currentTime + delta, max));
  }, []);

  const setVolume = useCallback((vol: number) => {
    const v = audioRef.current;
    if (!v) {
      return;
    }
    v.volume = Math.max(0, Math.min(1, vol));
    if (vol > 0 && v.muted) {
      v.muted = false;
    }
  }, []);

  const mute = useCallback(() => {
    if (audioRef.current) {
      audioRef.current.muted = true;
    }
  }, []);

  const unmute = useCallback(() => {
    if (audioRef.current) {
      audioRef.current.muted = false;
    }
  }, []);

  const toggleMute = useCallback(() => {
    const v = audioRef.current;
    if (!v) {
      return;
    }
    v.muted = !v.muted;
  }, []);

  const setPlaybackRate = useCallback((rate: number) => {
    if (audioRef.current) {
      audioRef.current.playbackRate = rate;
    }
  }, []);

  // ── Text tracks ────────────────────────────────────────────────────────────────────────────────
  //
  // Captions on `<audio>` are not the same problem as on `<video>`. There, adding a `<track>` is
  // enough: the browser paints the cues over the picture. An `<audio>` element has no visual
  // surface, so no browser renders anything — the cue text has to be pulled off the TextTrack API
  // and rendered as ordinary DOM. That is what this block exists for.
  //
  // Enabling puts a track in `'hidden'` rather than `'showing'`: both keep `cuechange` firing, but
  // `'hidden'` is the honest description of what happens ("active, the user agent is not displaying
  // it") and it means we can never end up painting a cue twice should a user agent ever grow a
  // native caption surface for audio.
  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) {
      return undefined;
    }

    // `cuechange` fires on the individual TextTrack, not on the list, so every caption track needs
    // its own listener — and tracks come and go while the player is mounted, so each change of the
    // list moves the listeners to the tracks it holds now.
    const onCueChange = () => setActiveCueText(readActiveCueText(cueTracksRef.current));
    const unsubscribe = () =>
      cueTracksRef.current.forEach((track) =>
        track.removeEventListener?.('cuechange', onCueChange)
      );

    const syncTracks = () => {
      unsubscribe();
      const cueTracks = getCaptionTracks<TextTrack>(audio.textTracks);
      cueTracksRef.current = cueTracks;
      cueTracks.forEach((track) => track.addEventListener?.('cuechange', onCueChange));
      setHasCaptions(cueTracks.length > 0);
      setCaptionsEnabled(isCaptionsActive(cueTracks));
      setActiveCueText(readActiveCueText(cueTracks));
    };

    const onTracksChange = () => {
      const choice = captionsChoiceRef.current;
      const tracks = getCaptionTracks<TextTrack>(audio.textTracks);
      const known = cueTracksRef.current;
      const added = tracks.filter((track) => !known.includes(track));
      const active = getActiveCaptionTrack(tracks);
      if (choice && (added.length > 0 || tracks.length !== known.length)) {
        applyCaptionsChoice(audio, choice);
      } else if (choice && active !== choice.applied) {
        // Same tracks, and not what the player turned on: the page has a menu of its own.
        captionsChoiceRef.current = {
          on: !!active,
          lastRead: active ?? choice.lastRead,
          applied: active,
        };
      } else if (!choice && !active) {
        // Firefox leaves off a `default` track that was not there from the start.
        selectCaptionTrack(
          tracks,
          added.find((track) => isDefaultTrack(audio, track))
        );
      }
      syncTracks();
    };

    // The tracks can have changed while this effect was off, as in a hidden `<Activity>`.
    if (captionsChoiceRef.current) {
      onTracksChange();
    } else {
      syncTracks();
    }

    // jsdom stubs `textTracks` without the EventTarget methods, so these are optional calls rather
    // than a hard dependency — the component must still mount under test.
    const list = audio.textTracks as TextTrackList | undefined;
    list?.addEventListener?.('addtrack', onTracksChange);
    list?.addEventListener?.('removetrack', onTracksChange);
    list?.addEventListener?.('change', onTracksChange);

    return () => {
      unsubscribe();
      list?.removeEventListener?.('addtrack', onTracksChange);
      list?.removeEventListener?.('removetrack', onTracksChange);
      list?.removeEventListener?.('change', onTracksChange);
    };
    // `currentSrc` is in the deps because swapping the source replaces the track list.
  }, [currentSrc]);

  const chooseCaptions = useCallback((on: boolean) => {
    const audio = audioRef.current;
    if (!audio) {
      return;
    }
    const tracks = getCaptionTracks<TextTrack>(audio.textTracks);
    if (tracks.length === 0) {
      return;
    }
    const previous = captionsChoiceRef.current;
    const active = getActiveCaptionTrack(tracks);
    // A track the player turned on for lack of the listener's language does not replace it.
    const choice: CaptionsChoice = {
      on,
      lastRead: active && active !== previous?.applied ? active : previous?.lastRead,
    };
    captionsChoiceRef.current = choice;
    applyCaptionsChoice(audio, choice);
    // The `change` event is not guaranteed for a programmatic `mode` assignment, so the derived
    // state is refreshed here instead of waiting to be told.
    setCaptionsEnabled(on);
    setActiveCueText(readActiveCueText(tracks));
  }, []);

  const enableCaptions = useCallback(() => chooseCaptions(true), [chooseCaptions]);
  const disableCaptions = useCallback(() => chooseCaptions(false), [chooseCaptions]);
  const toggleCaptions = useCallback(() => {
    const tracks = getCaptionTracks(audioRef.current?.textTracks);
    chooseCaptions(!isCaptionsActive(tracks));
  }, [chooseCaptions]);

  return {
    audioRef,
    playing,
    paused: !playing,
    ended,
    currentTime,
    duration,
    buffered,
    volume: volumeState,
    muted: mutedState,
    playbackRate: playbackRateState,
    isLoading,
    error,
    canPlay,
    currentSrc,
    peaks,
    peaksLoading,
    peaksError,
    analyser,
    audioContext,
    play,
    pause,
    toggle,
    seek,
    seekBy,
    setVolume,
    mute,
    unmute,
    toggleMute,
    setPlaybackRate,
    hasCaptions,
    captionsEnabled,
    activeCueText,
    enableCaptions,
    disableCaptions,
    toggleCaptions,
  };
}
