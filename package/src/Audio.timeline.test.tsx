import { render } from '@mantine-tests/core';
import { act, createElement } from 'react';

/**
 * Up to Mantine 9.9.2, a slider released before its next frame calls `onChangeEnd` first and
 * `onChange` with the last position after. The Mantine installed here may be newer, so the slider is
 * a stand-in and the tests call the two in either order.
 */
type SliderProps = import('@mantine/core').SliderProps;

let slider: SliderProps;

jest.mock('@mantine/core', () => ({
  ...jest.requireActual('@mantine/core'),
  Slider: (props: SliderProps) => {
    if (props.max !== 100) {
      slider = props;
    }
    return null;
  },
}));

// Loaded after the mock, since the transform does not hoist jest.mock. It also drops a React import that
// only JSX uses and refuses an imported name in a type: hence `createElement` and the inline imports.
const { Audio } = require('./Audio') as typeof import('./Audio');

const nextFrame = () =>
  act(() => new Promise<void>((resolve) => requestAnimationFrame(() => resolve())));

let isPaused: boolean;

beforeEach(() => {
  isPaused = true;
  const set = (paused: boolean) =>
    function (this: HTMLMediaElement) {
      if (isPaused !== paused) {
        isPaused = paused;
        this.dispatchEvent(new Event(paused ? 'pause' : 'play'));
      }
      return Promise.resolve();
    };
  const media = window.HTMLMediaElement.prototype;
  jest.spyOn(media, 'paused', 'get').mockImplementation(() => isPaused);
  jest.spyOn(media, 'play').mockImplementation(set(false));
  jest.spyOn(media, 'pause').mockImplementation(set(true) as () => void);
});

afterEach(() => {
  jest.restoreAllMocks();
});

function setup(ui: import('react').ReactElement, playing: boolean) {
  render(ui);
  const audio = document.querySelector('audio')!;
  Object.defineProperty(audio, 'duration', { configurable: true, value: 60 });
  act(() => {
    audio.currentTime = 10;
    audio.dispatchEvent(new Event('durationchange'));
    audio.dispatchEvent(new Event('timeupdate'));
    if (playing) {
      audio.play();
    }
  });
  expect(slider.max).toBe(60);
  expect(slider.value).toBe(10);
  return audio;
}

/** What the player shows once the page moves on: the bar must follow the time again. */
function playTo(audio: HTMLMediaElement, time: number) {
  act(() => {
    audio.currentTime = time;
    audio.dispatchEvent(new Event('timeupdate'));
  });
}

describe('Audio.Timeline, a quick click', () => {
  it.each([
    ['playing', true, false],
    ['paused', false, false],
    ['playing, with scrubSound,', true, true],
    ['paused, with scrubSound,', false, true],
  ])('seeks and leaves a %s track as it was', async (_name, playing, scrubSound) => {
    const audio = setup(createElement(Audio, { src: '/a.mp3', scrubSound }), playing);
    act(() => slider.onChangeEnd!(10));
    act(() => slider.onChange!(40));
    await nextFrame();
    expect(audio.currentTime).toBe(40);
    expect(audio.paused).toBe(!playing);
    playTo(audio, 41);
    expect(slider.value).toBe(41);
  });

  it('takes the next position for a new drag once a frame has passed', async () => {
    const audio = setup(createElement(Audio, { src: '/a.mp3' }), true);
    act(() => slider.onChangeEnd!(10));
    await nextFrame();
    act(() => slider.onChange!(20));
    expect(audio.paused).toBe(true);
    act(() => slider.onChangeEnd!(20));
    expect(audio.paused).toBe(false);
    expect(audio.currentTime).toBe(20);
  });

  it('stays paused when the click ends before the audio context has started', async () => {
    // Firefox and Safari open the context suspended, and start it a little later.
    const node = { connect: jest.fn() };
    const context = {
      state: 'suspended',
      createMediaElementSource: () => node,
      createAnalyser: () => node,
      resume: jest.fn(async () => {
        await new Promise((resolve) => setTimeout(resolve, 10));
        context.state = 'running';
      }),
      close: async () => {},
    };
    Object.assign(window, {
      AudioContext: jest.fn(() => context),
      // With a context the player also reads the file for its waveform, which never comes here.
      fetch: () => new Promise(() => {}),
    });
    try {
      const audio = setup(createElement(Audio, { src: '/a.mp3', scrubSound: true }), false);
      act(() => slider.onChange!(40));
      act(() => slider.onChangeEnd!(40));
      await act(() => new Promise((resolve) => setTimeout(resolve, 30)));
      expect(context.resume).toHaveBeenCalled();
      expect(audio.currentTime).toBe(40);
      expect(audio.paused).toBe(true);
    } finally {
      delete (window as unknown as Record<string, unknown>).AudioContext;
      delete (window as unknown as Record<string, unknown>).fetch;
    }
  });
});
