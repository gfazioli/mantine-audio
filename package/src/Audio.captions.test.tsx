import { render, screen, userEvent } from '@mantine-tests/core';
import React, { act, useState } from 'react';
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
  const TRACKS = [
    { src: '/en.vtt', srcLang: 'en', default: true },
    { src: '/it.vtt', srcLang: 'it' },
  ];
  const episode = (english = 'disabled', italian = 'disabled') => [
    new FakeTextTrack('captions', english, null, 'en'),
    new FakeTextTrack('captions', italian, null, 'it'),
  ];
  const modes = (tracks: FakeTextTrack[]) => tracks.map((track) => track.mode);
  const press = (label: string) => userEvent.click(screen.getByLabelText(label));
  let now = 0;

  beforeEach(() => {
    now = 1000;
    jest.spyOn(performance, 'now').mockImplementation(() => now);
  });
  afterEach(() => jest.restoreAllMocks());

  /** Plays the first episode and returns what changes it, each step as a browser reports it. */
  function play(first: FakeTextTrack[]) {
    const list = installTracks(first);
    render(<Audio src="/a.mp3" tracks={TRACKS} />);
    now += 5000;
    const report = () => act(() => void list.dispatchEvent(new Event('change')));
    return {
      next(tracks: FakeTextTrack[]) {
        linkElements(...tracks);
        list.set([]);
        list.set(tracks);
        return tracks;
      },
      /** Chromium and Safari turn a `default` track on by themselves, right after it arrives. */
      browserTurnsOn(track: FakeTextTrack) {
        now += 3;
        track.mode = 'showing';
        report();
      },
      /** A menu of the page's own, which sets the modes with no word to the player. */
      pageSelects(tracks: FakeTextTrack[], selected?: FakeTextTrack, after = 5000) {
        now += after;
        tracks.forEach((track) => {
          track.mode = track === selected ? 'hidden' : 'disabled';
        });
        report();
      },
    };
  }

  it('turns back on only the track that was on', async () => {
    const tracks = episode('showing');
    play(tracks);

    await press('Disable captions');
    expect(modes(tracks)).toEqual(['disabled', 'disabled']);
    await press('Enable captions');

    expect(modes(tracks)).toEqual(['hidden', 'disabled']);
  });

  it('keeps captions on, in the same language, in the next episodes', async () => {
    const first = episode('disabled', 'hidden');
    const player = play(first);
    await press('Disable captions');
    await press('Enable captions');

    const second = player.next(episode());
    expect(modes(second)).toEqual(['disabled', 'hidden']);
    expect(screen.getByLabelText('Disable captions')).toBeTruthy();

    player.browserTurnsOn(second[0]);
    expect(modes(second)).toEqual(['disabled', 'hidden']);

    expect(modes(player.next(episode()))).toEqual(['disabled', 'hidden']);
  });

  it('turns on the `default` track when the next episode lacks the language', async () => {
    const player = play([new FakeTextTrack('captions', 'disabled', null, 'fr')]);
    await press('Enable captions');

    expect(modes(player.next(episode()))).toEqual(['hidden', 'disabled']);
  });

  it('keeps captions off when the browser turns on the `default` track of the next episode', async () => {
    const player = play(episode('showing'));
    await press('Disable captions');

    const second = player.next(episode());
    player.browserTurnsOn(second[0]);

    expect(modes(second)).toEqual(['disabled', 'disabled']);
    expect(screen.getByLabelText('Enable captions')).toBeTruthy();
  });

  it('leaves the browser alone when no choice was made', () => {
    const player = play(episode('showing'));

    const second = player.next(episode());
    expect(modes(second)).toEqual(['hidden', 'disabled']);
    player.browserTurnsOn(second[0]);

    expect(modes(second)).toEqual(['showing', 'disabled']);
  });

  it("leaves the modes to a page with its own menu that never uses the player's", () => {
    const first = episode('showing');
    const player = play(first);
    player.pageSelects(first);

    expect(modes(player.next(episode('disabled', 'hidden')))).toEqual(['disabled', 'hidden']);
  });

  it("follows the page's own menu once a choice was made", async () => {
    const first = episode('showing');
    const player = play(first);
    await press('Disable captions');
    player.pageSelects(first, first[1]);

    const second = player.next(episode());
    expect(modes(second)).toEqual(['disabled', 'hidden']);

    player.pageSelects(second);
    expect(modes(player.next(episode()))).toEqual(['disabled', 'disabled']);
  });

  it('follows a page that picks a track as soon as the episode starts', async () => {
    const player = play(episode('showing'));
    await press('Disable captions');

    const second = player.next(episode());
    player.pageSelects(second, second[1], 100);

    expect(modes(second)).toEqual(['disabled', 'hidden']);
    expect(modes(player.next(episode()))).toEqual(['disabled', 'hidden']);
  });

  it('keeps the choice when the tracks change in the same handler', async () => {
    const list = installTracks(episode());
    render(<Audio src="/a.mp3" tracks={TRACKS} />);
    await press('Enable captions');

    // The browser reports the change of mode when the tracks it was about are already gone.
    const second = episode();
    list.set(second, true);

    expect(modes(second)).toEqual(['hidden', 'disabled']);
  });

  it('keeps the choice over an episode with no tracks', async () => {
    const player = play(episode());
    await press('Enable captions');

    player.next([]);

    expect(modes(player.next(episode()))).toEqual(['hidden', 'disabled']);
  });
});

describe('Audio captions statics', () => {
  it('exposes the two new sub-components', () => {
    expect(Audio.Captions).toBeDefined();
    expect(Audio.CaptionsButton).toBeDefined();
  });
});
