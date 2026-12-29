import { render, screen, userEvent } from '@mantine-tests/core';
import { fireEvent } from '@testing-library/react';
import React, { act } from 'react';
import { Audio } from './Audio';

/**
 * The shortcuts act on the media element, so that is what these read: jsdom keeps `currentTime` and
 * `volume` as plain values, and `play` and `pause` are stand-ins.
 */
let play: jest.SpyInstance;

beforeEach(() => {
  play = jest.spyOn(window.HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined);
  jest.spyOn(window.HTMLMediaElement.prototype, 'pause').mockImplementation(() => {});
});

afterEach(() => {
  jest.restoreAllMocks();
});

function setup(ui = <Audio src="/a.mp3" data-testid="player" />) {
  render(ui);
  const audio = document.querySelector('audio')!;
  Object.defineProperty(audio, 'duration', { configurable: true, value: 100 });
  act(() => {
    audio.currentTime = 50;
    audio.volume = 0.5;
    for (const type of ['durationchange', 'timeupdate', 'volumechange']) {
      audio.dispatchEvent(new Event(type));
    }
  });
  return audio;
}

describe('Audio slider names', () => {
  it('names the two thumbs, the elements that take the focus', () => {
    setup();
    expect(screen.getByRole('slider', { name: 'Seek' })).toBeInTheDocument();
    expect(screen.getByRole('slider', { name: 'Volume' })).toBeInTheDocument();
  });

  it('lets the caller change them with `aria-label` or `thumbLabel`', () => {
    setup(
      <Audio src="/a.mp3">
        <Audio.Timeline sliderProps={{ 'aria-label': 'Posizione' }} />
        <Audio.Timeline sliderProps={{ thumbLabel: 'Tempo' }} />
        <Audio.VolumeSlider aria-label="Volume principale" />
        <Audio.VolumeSlider thumbLabel="Cuffie" />
      </Audio>
    );
    expect(screen.getAllByRole('slider').map((s) => s.getAttribute('aria-label'))).toEqual([
      'Posizione',
      'Tempo',
      'Volume principale',
      'Cuffie',
    ]);
  });
});

describe('Audio shortcuts', () => {
  it.each([
    ['Seek', 'ArrowLeft', 49.99, 0.5],
    ['Seek', 'ArrowRight', 50.01, 0.5],
    ['Seek', 'ArrowUp', 50.01, 0.5],
    ['Seek', 'ArrowDown', 49.99, 0.5],
    ['Volume', 'ArrowLeft', 50, 0.49],
    ['Volume', 'ArrowRight', 50, 0.51],
    ['Volume', 'ArrowUp', 50, 0.51],
    ['Volume', 'ArrowDown', 50, 0.49],
  ])('on the %s slider %s only moves the slider', (name, key, time, volume) => {
    const audio = setup();
    fireEvent.keyDown(screen.getByRole('slider', { name }), { key, code: key });
    expect(audio.currentTime).toBeCloseTo(time);
    expect(audio.volume).toBeCloseTo(volume);
  });

  it('leaves Space to a focused button', async () => {
    const audio = setup();
    act(() => screen.getByLabelText('Mute').focus());
    await userEvent.keyboard(' ');
    expect(play).not.toHaveBeenCalled();
    expect(audio.muted).toBe(true);
  });

  it('leaves every key to an open menu', async () => {
    const audio = setup();
    await userEvent.click(screen.getByLabelText(/Playback speed/));
    const menu = await screen.findByRole('menu');
    for (const key of ['ArrowDown', 'ArrowLeft', 'k', 'm', ' ']) {
      fireEvent.keyDown(menu, { key, code: key });
    }
    expect(play).not.toHaveBeenCalled();
    expect([audio.currentTime, audio.volume, audio.muted]).toEqual([50, 0.5, false]);
  });

  it('work in a player that sits inside a control of the page', () => {
    const audio = setup(
      <div role="listbox">
        <Audio src="/a.mp3" data-testid="player" />
      </div>
    );
    fireEvent.keyDown(screen.getByTestId('player'), { key: 'ArrowLeft' });
    expect(audio.currentTime).toBe(45);
  });

  it.each(['ctrlKey', 'metaKey', 'altKey'])(
    'leaves a key pressed with %s to the browser',
    (mod) => {
      const audio = setup();
      for (const key of ['l', 'j', 'k', 'm', 'ArrowLeft', '.']) {
        // `fireEvent` returns false when the event was cancelled.
        expect(fireEvent.keyDown(screen.getByTestId('player'), { key, [mod]: true })).toBe(true);
      }
      expect(play).not.toHaveBeenCalled();
      expect([audio.currentTime, audio.playbackRate]).toEqual([50, 1]);
    }
  );

  it.each(['player', 'button', 'slider'])('still work with the focus on the %s', (where) => {
    const audio = setup();
    const target = {
      player: () => screen.getByTestId('player'),
      button: () => screen.getByLabelText('Mute'),
      slider: () => screen.getByRole('slider', { name: 'Seek' }),
    }[where]!();

    fireEvent.keyDown(target, { key: 'l' });
    expect(audio.currentTime).toBe(60);
    fireEvent.keyDown(target, { key: '>', shiftKey: true });
    expect(audio.playbackRate).toBe(1.25);
    fireEvent.keyDown(target, { key: 'k' });
    expect(play).toHaveBeenCalledTimes(1);
  });

  it('still take the arrows and Space outside a control that uses them', () => {
    const audio = setup();
    fireEvent.keyDown(screen.getByLabelText('Mute'), { key: 'ArrowLeft' });
    expect(audio.currentTime).toBe(45);
    fireEvent.keyDown(screen.getByTestId('player'), { key: ' ' });
    expect(play).toHaveBeenCalledTimes(1);
  });
});
