import { render, screen, userEvent } from '@mantine-tests/core';
import React, { act, Activity, useState } from 'react';
import { Audio, type AudioTextTrack } from './Audio';

/**
 * jsdom ships a stub of the TextTrack API: `audio.textTracks.length` stays `0` even with a `<track>`
 * in the DOM, `textTracks.addEventListener` is `undefined` and `trackElement.track` is `undefined`.
 * So the captions behaviour cannot be driven through real markup here — the element is given a fake
 * track list instead, installed on `HTMLMediaElement.prototype` before render so the mount effect
 * sees it.
 *
 * What that buys is coverage of the parts most likely to break: which mode a track is put in, that
 * the button and the cue renderer never disagree, and that a cue cannot leak through after captions
 * are switched off. What it cannot prove is that a browser actually fires `cuechange` — that is
 * verified against a real rendered player instead.
 */

type Cue = { text: string };

class FakeTextTrack {
  kind: string;
  mode: string;
  language: string;
  activeCues: Cue[] | null;
  private handlers = new Map<string, Set<() => void>>();

  constructor(kind = 'captions', mode = 'disabled', cues: Cue[] | null = null, language = '') {
    this.language = language;
    this.kind = kind;
    this.mode = mode;
    this.activeCues = cues;
  }

  addEventListener(type: string, fn: () => void) {
    if (!this.handlers.has(type)) {
      this.handlers.set(type, new Set());
    }
    this.handlers.get(type)!.add(fn);
  }

  removeEventListener(type: string, fn: () => void) {
    this.handlers.get(type)?.delete(fn);
  }

  /** Simulates the browser advancing to a cue. */
  emitCueChange(cues: Cue[] | null) {
    this.activeCues = cues;
    act(() => {
      this.handlers.get('cuechange')?.forEach((fn) => fn());
    });
  }

  get listenerCount() {
    return this.handlers.get('cuechange')?.size ?? 0;
  }
}

/** Array-like, exactly as a live `TextTrackList` is, and it tells its listeners when it changes. */
class FakeTrackList extends EventTarget {
  [index: number]: FakeTextTrack;
  length = 0;

  set(tracks: FakeTextTrack[], isChangePending = false) {
    const before = Array.from(this);
    for (let i = 0; i < Math.max(this.length, tracks.length); i += 1) {
      this[i] = tracks[i];
    }
    this.length = tracks.length;
    // One event for each track, the ones that went first, as in a browser.
    const report = (type: string, changed: FakeTextTrack[]) =>
      changed.forEach((track) => this.dispatchEvent(Object.assign(new Event(type), { track })));
    act(() => {
      if (isChangePending) {
        this.dispatchEvent(new Event('change'));
      }
      report(
        'removetrack',
        before.filter((track) => !tracks.includes(track))
      );
      report(
        'addtrack',
        tracks.filter((track) => !before.includes(track))
      );
    });
  }
}

const originalDescriptor = Object.getOwnPropertyDescriptor(
  window.HTMLMediaElement.prototype,
  'textTracks'
);

function installTracks(tracks: FakeTextTrack[] = []) {
  const list = new FakeTrackList();
  list.set(tracks);
  Object.defineProperty(window.HTMLMediaElement.prototype, 'textTracks', {
    configurable: true,
    get: () => list,
  });
  return list;
}

/** jsdom gives a `<track>` no `track`: link the elements to the fake ones, in order. */
function linkElements(...tracks: FakeTextTrack[]) {
  document.querySelectorAll('audio > track').forEach((element, index) => {
    Object.defineProperty(element, 'track', { configurable: true, value: tracks[index] });
  });
}

afterEach(() => {
  if (originalDescriptor) {
    Object.defineProperty(window.HTMLMediaElement.prototype, 'textTracks', originalDescriptor);
  } else {
    delete (window.HTMLMediaElement.prototype as unknown as Record<string, unknown>).textTracks;
  }
});

describe('Audio tracks prop', () => {
  it('renders each entry as a <track> child of the <audio> element', () => {
    render(
      <Audio
        src="/a.mp3"
        tracks={[
          { src: '/en.vtt', srcLang: 'en', label: 'English', default: true },
          { src: '/it.vtt', kind: 'subtitles', srcLang: 'it', label: 'Italiano' },
        ]}
      />
    );

    // Inside the media element, not merely somewhere in the tree — `children` render outside it,
    // which is the whole reason this prop has to exist.
    const tracks = document.querySelectorAll('audio > track');
    expect(tracks).toHaveLength(2);

    expect(tracks[0].getAttribute('src')).toBe('/en.vtt');
    expect(tracks[0].getAttribute('srclang')).toBe('en');
    expect(tracks[0].getAttribute('label')).toBe('English');
    expect(tracks[0].hasAttribute('default')).toBe(true);

    expect(tracks[1].getAttribute('kind')).toBe('subtitles');
    expect(tracks[1].hasAttribute('default')).toBe(false);
  });

  it('defaults a track kind to captions', () => {
    render(<Audio src="/a.mp3" tracks={[{ src: '/en.vtt', srcLang: 'en' }]} />);
    expect(document.querySelector('audio > track')?.getAttribute('kind')).toBe('captions');
  });

  it('renders no track element when tracks is absent or empty', () => {
    const { unmount } = render(<Audio src="/a.mp3" />);
    expect(document.querySelectorAll('audio > track')).toHaveLength(0);
    unmount();

    render(<Audio src="/a.mp3" tracks={[]} />);
    expect(document.querySelectorAll('audio > track')).toHaveLength(0);
  });

  it('keeps the tracks alongside sources', () => {
    render(
      <Audio
        sources={[{ src: '/a.ogg', type: 'audio/ogg' }]}
        tracks={[{ src: '/en.vtt', srcLang: 'en' }]}
      />
    );
    expect(document.querySelectorAll('audio > source')).toHaveLength(1);
    expect(document.querySelectorAll('audio > track')).toHaveLength(1);
  });
});

describe('Audio.CaptionsButton', () => {
  it('renders nothing when the player has no text track', () => {
    render(<Audio src="/a.mp3" />);
    expect(screen.queryByLabelText(/captions/i)).toBeNull();
  });

  it('renders nothing when the only tracks are non-caption kinds', () => {
    installTracks([new FakeTextTrack('chapters'), new FakeTextTrack('metadata')]);
    render(<Audio src="/a.mp3" />);
    expect(screen.queryByLabelText(/captions/i)).toBeNull();
  });

  it('appears in the default control bar as soon as a caption track exists', () => {
    installTracks([new FakeTextTrack('captions')]);
    render(<Audio src="/a.mp3" />);

    const button = screen.getByLabelText('Enable captions');
    expect(button.getAttribute('aria-pressed')).toBe('false');
    expect(button.getAttribute('data-state')).toBe('off');
  });

  it('puts the track in `hidden` rather than `showing` when toggled on', async () => {
    // `hidden` keeps `cuechange` firing while telling the user agent not to draw anything, which is
    // what lets Audio.Captions own the rendering without any risk of a cue being painted twice.
    const track = new FakeTextTrack('captions');
    installTracks([track]);
    render(<Audio src="/a.mp3" />);

    await userEvent.click(screen.getByLabelText('Enable captions'));

    expect(track.mode).toBe('hidden');
    expect(screen.getByLabelText('Disable captions').getAttribute('aria-pressed')).toBe('true');
  });

  it('disables the track when toggled back off', async () => {
    const track = new FakeTextTrack('captions', 'hidden');
    installTracks([track]);
    render(<Audio src="/a.mp3" />);

    await userEvent.click(screen.getByLabelText('Disable captions'));

    expect(track.mode).toBe('disabled');
    expect(screen.getByLabelText('Enable captions')).toBeTruthy();
  });

  it('treats a `default` track as already on, since the browser puts it in `showing`', () => {
    installTracks([new FakeTextTrack('captions', 'showing')]);
    render(<Audio src="/a.mp3" />);
    expect(screen.getByLabelText('Disable captions').getAttribute('aria-pressed')).toBe('true');
  });

  it('accepts custom labels', () => {
    installTracks([new FakeTextTrack('captions')]);
    render(
      <Audio src="/a.mp3" controls={false}>
        <Audio.CaptionsButton enableLabel="Sottotitoli" disableLabel="Nascondi" />
      </Audio>
    );
    expect(screen.getByLabelText('Sottotitoli')).toBeTruthy();
  });
});

describe('Audio.Captions', () => {
  it('renders the active cue text — nothing else on an <audio> element does', () => {
    const track = new FakeTextTrack('captions', 'hidden');
    installTracks([track]);
    render(<Audio src="/a.mp3" />);

    track.emitCueChange([{ text: 'A slow piano figure' }]);

    expect(screen.getByText('A slow piano figure')).toBeTruthy();
  });

  it('joins simultaneous cues on separate lines', () => {
    const track = new FakeTextTrack('captions', 'hidden');
    installTracks([track]);
    render(<Audio src="/a.mp3" />);

    track.emitCueChange([{ text: '— Narrator:' }, { text: 'and then it stopped' }]);

    expect(screen.getByText(/— Narrator:/)).toBeTruthy();
    expect(screen.getByText(/and then it stopped/)).toBeTruthy();
  });

  it('replaces the previous cue instead of accumulating', () => {
    const track = new FakeTextTrack('captions', 'hidden');
    installTracks([track]);
    render(<Audio src="/a.mp3" />);

    track.emitCueChange([{ text: 'first line' }]);
    track.emitCueChange([{ text: 'second line' }]);

    expect(screen.queryByText('first line')).toBeNull();
    expect(screen.getByText('second line')).toBeTruthy();
  });

  it('renders nothing while captions are disabled', () => {
    const track = new FakeTextTrack('captions', 'disabled', [{ text: 'must not show' }]);
    installTracks([track]);
    render(<Audio src="/a.mp3" />);

    expect(screen.queryByText('must not show')).toBeNull();
  });

  it('clears the cue when captions are switched off mid-line', async () => {
    const track = new FakeTextTrack('captions', 'hidden');
    installTracks([track]);
    render(<Audio src="/a.mp3" />);

    track.emitCueChange([{ text: 'visible for now' }]);
    expect(screen.getByText('visible for now')).toBeTruthy();

    await userEvent.click(screen.getByLabelText('Disable captions'));

    expect(screen.queryByText('visible for now')).toBeNull();
  });

  it('is a polite live region, so a screen reader announces each new line', () => {
    const track = new FakeTextTrack('captions', 'hidden');
    installTracks([track]);
    render(<Audio src="/a.mp3" />);

    track.emitCueChange([{ text: 'announce me' }]);

    const box = screen.getByText('announce me');
    expect(box.getAttribute('aria-live')).toBe('polite');
    expect(box.getAttribute('aria-atomic')).toBe('true');
  });

  it('collapses away between cues by default', () => {
    const track = new FakeTextTrack('captions', 'hidden');
    installTracks([track]);
    render(
      <Audio src="/a.mp3" controls={false}>
        <Audio.Captions data-testid="cc" />
      </Audio>
    );

    track.emitCueChange([{ text: 'here' }]);
    expect(screen.getByTestId('cc')).toBeTruthy();

    track.emitCueChange(null);
    expect(screen.queryByTestId('cc')).toBeNull();
  });

  it('holds its space between cues when keepSpace is set', () => {
    const track = new FakeTextTrack('captions', 'hidden');
    installTracks([track]);
    render(
      <Audio src="/a.mp3" controls={false}>
        <Audio.Captions keepSpace data-testid="cc" />
      </Audio>
    );

    track.emitCueChange(null);

    const box = screen.getByTestId('cc');
    expect(box.getAttribute('data-empty')).toBe('true');
    expect(box.textContent).toBe('');
  });

  it('shows a placeholder between cues when one is given', () => {
    const track = new FakeTextTrack('captions', 'hidden');
    installTracks([track]);
    render(
      <Audio src="/a.mp3" controls={false}>
        <Audio.Captions placeholder="♪" />
      </Audio>
    );

    track.emitCueChange(null);

    expect(screen.getByText('♪')).toBeTruthy();
  });

  it('renders nothing at all when the player has no track', () => {
    render(
      <Audio src="/a.mp3" controls={false}>
        <Audio.Captions keepSpace data-testid="cc" />
      </Audio>
    );
    expect(screen.queryByTestId('cc')).toBeNull();
  });

  it('detaches its cuechange listener on unmount', () => {
    const track = new FakeTextTrack('captions', 'hidden');
    installTracks([track]);
    const { unmount } = render(<Audio src="/a.mp3" />);

    expect(track.listenerCount).toBe(1);
    unmount();
    expect(track.listenerCount).toBe(0);
  });
});

describe('Audio.Captions with tracks changed after mount', () => {
  /** Renders a player and returns what changes its tracks, as an app does: with no remount. */
  function renderTracks(initial?: AudioTextTrack[]) {
    let setTracks: (tracks: AudioTextTrack[]) => void;
    function Player() {
      const [tracks, set] = useState(initial);
      setTracks = set;
      return <Audio src="/a.mp3" tracks={tracks} />;
    }
    render(<Player />);
    return (tracks: AudioTextTrack[]) => act(() => setTracks(tracks));
  }

  it('renders the cues of a track added after mount', () => {
    const list = installTracks();
    render(<Audio src="/a.mp3" />);
    expect(screen.queryByLabelText(/captions/i)).toBeNull();

    const track = new FakeTextTrack('captions', 'hidden');
    list.set([track]);
    expect(screen.getByLabelText('Disable captions')).toBeTruthy();

    track.emitCueChange([{ text: 'late, and still read' }]);
    expect(screen.getByText('late, and still read')).toBeTruthy();
  });

  it('follows the new track when one replaces another', () => {
    const first = new FakeTextTrack('captions', 'hidden');
    const list = installTracks([first]);
    render(<Audio src="/a.mp3" />);

    const second = new FakeTextTrack('subtitles', 'hidden');
    list.set([second]);
    expect(first.listenerCount).toBe(0);
    expect(second.listenerCount).toBe(1);

    second.emitCueChange([{ text: 'nuova traccia' }]);
    expect(screen.getByText('nuova traccia')).toBeTruthy();
  });

  it('clears the cue and the button when the last track is removed', () => {
    const track = new FakeTextTrack('captions', 'hidden');
    const list = installTracks([track]);
    render(<Audio src="/a.mp3" />);
    track.emitCueChange([{ text: 'about to go' }]);

    list.set([]);

    expect(screen.queryByText('about to go')).toBeNull();
    expect(screen.queryByLabelText(/captions/i)).toBeNull();
    expect(track.listenerCount).toBe(0);
  });

  it('turns on a `default` track added after mount, which Firefox leaves off', () => {
    const list = installTracks();
    renderTracks()([{ src: '/en.vtt', default: true }]);

    const track = new FakeTextTrack('captions', 'disabled');
    linkElements(track);
    list.set([track]);

    expect(track.mode).toBe('hidden');
    expect(screen.getByLabelText('Disable captions')).toBeTruthy();
  });

  it.each([
    ['not marked as default', { src: '/en.vtt' }, 'captions'],
    ['of a kind that is not read', { src: '/en.vtt', kind: 'chapters', default: true }, 'chapters'],
  ] as const)('leaves off an added track %s', (_, entry, kind) => {
    const list = installTracks();
    renderTracks()([entry]);

    const track = new FakeTextTrack(kind, 'disabled');
    linkElements(track);
    list.set([track]);

    expect(track.mode).toBe('disabled');
  });

  it('does not turn captions back on when another language arrives', async () => {
    const english = new FakeTextTrack('captions', 'hidden');
    const list = installTracks([english]);
    render(<Audio src="/a.mp3" tracks={[{ src: '/en.vtt', default: true }]} />);
    linkElements(english);
    await userEvent.click(screen.getByLabelText('Disable captions'));

    list.set([english, new FakeTextTrack('subtitles', 'disabled')]);

    expect(english.mode).toBe('disabled');
  });

  it('leaves captions off when a new `default` track arrives after the listener turned them off', async () => {
    const first = new FakeTextTrack('captions', 'hidden');
    const list = installTracks([first]);
    render(<Audio src="/a.mp3" tracks={[{ src: '/en.vtt', default: true }]} />);
    await userEvent.click(screen.getByLabelText('Disable captions'));

    const next = new FakeTextTrack('captions', 'disabled');
    linkElements(next);
    list.set([next]);

    expect(next.mode).toBe('disabled');
  });

  it('keeps the element of a track that stays when one before it goes', () => {
    const english = { src: '/en.vtt', srcLang: 'en' };
    const italian = { src: '/it.vtt', srcLang: 'it' };
    const setTracks = renderTracks([english, italian]);
    const element = document.querySelector('track[srclang="it"]');

    setTracks([italian]);

    expect(document.querySelector('track[srclang="it"]')).toBe(element);
  });
});

describe("The listener's choice of captions", () => {
  const episode = (...languages: string[]) =>
    languages.map((language) => new FakeTextTrack('captions', 'disabled', null, language));
  /** The languages that are on, with the mode of each. */
  const on = (tracks: FakeTextTrack[]) =>
    tracks.filter((track) => track.mode !== 'disabled').map((t) => `${t.language}:${t.mode}`);

  /** A player, with each step reported as a browser reports it. */
  function play(first: FakeTextTrack[], defaultLanguage?: string) {
    let count = 0;
    let setTracks: (tracks: AudioTextTrack[]) => void;
    const entries = (tracks: FakeTextTrack[], isDefault?: string) => {
      count += 1;
      return tracks.map(({ language }) => ({
        src: `/${count}-${language}.vtt`,
        srcLang: language,
        default: language === isDefault,
      }));
    };
    const initial = entries(first, defaultLanguage);
    function Player() {
      const [tracks, set] = useState<AudioTextTrack[]>(initial);
      setTracks = set;
      return <Audio src="/a.mp3" tracks={tracks} />;
    }
    const list = installTracks(first);
    render(<Player />);
    linkElements(...first);
    const reportChange = () => act(() => void list.dispatchEvent(new Event('change')));

    return {
      /** Chromium and Safari do this when a track arrives, and Safari at the first play too. */
      browserTurnsOnDefault() {
        document.querySelectorAll('audio > track').forEach((element) => {
          if ((element as HTMLTrackElement).default) {
            (element as HTMLTrackElement).track.mode = 'showing';
          }
        });
        reportChange();
      },
      async press(label: string) {
        await userEvent.click(screen.getByLabelText(label));
        reportChange();
      },
      next(tracks: FakeTextTrack[], isDefault?: string, isChangePending = false) {
        act(() => setTracks(entries(tracks, isDefault)));
        linkElements(...tracks);
        list.set(tracks, isChangePending);
        reportChange();
        return tracks;
      },
      keepOnly(tracks: FakeTextTrack[]) {
        list.set(tracks);
        reportChange();
      },
      /** A menu of the page's own, which sets the modes with no word to the player. */
      pageSelects(tracks: FakeTextTrack[], language?: string, mode = 'hidden') {
        tracks.forEach((track) => {
          track.mode = track.language === language ? mode : 'disabled';
        });
        reportChange();
      },
    };
  }

  it('turns back on only the track that was on', async () => {
    const tracks = episode('en', 'it');
    const player = play(tracks, 'en');
    player.browserTurnsOnDefault();
    expect(on(tracks)).toEqual(['en:showing']);

    await player.press('Disable captions');
    expect(on(tracks)).toEqual([]);
    await player.press('Enable captions');

    expect(on(tracks)).toEqual(['en:hidden']);
  });

  it('keeps captions on, in the same language, in the next episodes', async () => {
    const first = episode('en', 'it');
    const player = play(first);
    player.pageSelects(first, 'it');
    await player.press('Disable captions');
    await player.press('Enable captions');

    const second = player.next(episode('en', 'it'), 'en');
    player.browserTurnsOnDefault();
    expect(on(second)).toEqual(['it:hidden']);
    expect(screen.getByLabelText('Disable captions')).toBeTruthy();

    expect(on(player.next(episode('en', 'it')))).toEqual(['it:hidden']);
  });

  it('goes back to the language of the listener after an episode without it', async () => {
    const player = play(episode('it'));
    await player.press('Enable captions');

    expect(on(player.next(episode('fr', 'en'), 'en'))).toEqual(['en:hidden']);
    await player.press('Disable captions');
    await player.press('Enable captions');

    expect(on(player.next(episode('en', 'it'), 'en'))).toEqual(['it:hidden']);
  });

  it('keeps captions off when the next episode has a `default` track', async () => {
    const player = play(episode('en', 'it'), 'en');
    player.browserTurnsOnDefault();
    await player.press('Disable captions');

    const second = player.next(episode('en', 'it'), 'en');
    player.browserTurnsOnDefault();

    expect(on(second)).toEqual([]);
    expect(screen.getByLabelText('Enable captions')).toBeTruthy();
  });

  it('keeps captions off at the first play, when Safari looks for a `default` track again', async () => {
    const tracks = episode('en', 'it');
    const player = play(tracks, 'en');
    player.browserTurnsOnDefault();
    await player.press('Disable captions');

    player.browserTurnsOnDefault();

    expect(on(tracks)).toEqual([]);
  });

  it('turns on another track when the one being read goes', async () => {
    const [english, italian] = episode('en', 'it');
    const player = play([english, italian]);
    player.pageSelects([english, italian], 'it');
    await player.press('Disable captions');
    await player.press('Enable captions');

    player.keepOnly([english]);

    expect(on([english])).toEqual(['en:hidden']);
  });

  it('leaves the browser alone when no choice was made', () => {
    const player = play(episode('en', 'it'), 'en');
    player.browserTurnsOnDefault();

    const second = player.next(episode('en', 'it'), 'it');
    expect(on(second)).toEqual(['it:hidden']);
    player.browserTurnsOnDefault();

    expect(on(second)).toEqual(['it:showing']);
  });

  it("leaves the modes to a page with its own menu that never uses the player's", () => {
    const first = episode('en', 'it');
    const player = play(first, 'en');
    player.pageSelects(first);
    expect(on(first)).toEqual([]);

    const second = player.next(episode('en', 'it'));
    expect(on(second)).toEqual([]);
    player.pageSelects(second, 'it', 'showing');
    expect(on(second)).toEqual(['it:showing']);
  });

  it.each(['hidden', 'showing'])(
    "follows the page's own menu once a choice was made, in `%s` mode",
    async (mode) => {
      const first = episode('en', 'it');
      const player = play(first, 'en');
      player.browserTurnsOnDefault();
      await player.press('Disable captions');
      player.pageSelects(first, 'it', mode);
      expect(on(first)).toEqual([`it:${mode}`]);

      const second = player.next(episode('en', 'it'), 'en');
      expect(on(second)).toEqual(['it:hidden']);

      player.pageSelects(second);
      expect(on(player.next(episode('en', 'it'), 'en'))).toEqual([]);
    }
  );

  it("remembers the language when the page's own menu turns captions off", async () => {
    const first = episode('en', 'it');
    const player = play(first);
    await player.press('Enable captions');
    player.pageSelects(first, 'it');
    player.pageSelects(first);

    const second = player.next(episode('en', 'it'), 'en');
    expect(on(second)).toEqual([]);
    await player.press('Enable captions');

    expect(on(second)).toEqual(['it:hidden']);
  });

  it('keeps the choice for tracks that change while the player is in a hidden `<Activity>`', async () => {
    const first = episode('en', 'it');
    const list = installTracks(first);
    let setMode: (mode: 'visible' | 'hidden') => void;
    function Page() {
      const [mode, set] = useState<'visible' | 'hidden'>('visible');
      setMode = set;
      return (
        <Activity mode={mode}>
          <Audio src="/a.mp3" />
        </Activity>
      );
    }
    render(<Page />);
    await userEvent.click(screen.getByLabelText('Enable captions'));

    act(() => setMode('hidden'));
    const second = episode('en', 'it');
    list.set(second);
    expect(on(second)).toEqual([]);
    act(() => setMode('visible'));

    expect(on(second)).toEqual(['en:hidden']);
  });

  it('keeps the choice when the tracks change in the same handler', async () => {
    const player = play(episode('en', 'it'));
    await player.press('Enable captions');

    // The browser reports the change of mode when the tracks it was about are already gone.
    const second = player.next(episode('en', 'it'), undefined, true);

    expect(on(second)).toEqual(['en:hidden']);
  });

  it('keeps the choice over an episode with no tracks', async () => {
    const player = play(episode('en', 'it'));
    await player.press('Enable captions');

    player.next([]);

    expect(on(player.next(episode('en', 'it')))).toEqual(['en:hidden']);
  });
});

describe('Audio captions statics', () => {
  it('exposes the two new sub-components', () => {
    expect(Audio.Captions).toBeDefined();
    expect(Audio.CaptionsButton).toBeDefined();
  });
});
