import { render, screen } from '@mantine-tests/core';
import { fireEvent } from '@testing-library/react';
import React, { act } from 'react';
import { Audio } from './Audio';

/**
 * A browser plays a file from another origin with no `crossorigin` attribute, but a
 * `MediaElementAudioSourceNode` made from it outputs silence. So the player must keep that element
 * out of the Web Audio graph: `createMediaElementSource` is what these tests watch.
 */
const createMediaElementSource = jest.fn(() => ({ connect: jest.fn() }));

class FakeAudioContext {
  state = 'running';
  destination = {};
  createMediaElementSource = createMediaElementSource;
  createAnalyser = () => ({ connect: jest.fn(), fftSize: 256, frequencyBinCount: 128 });
  resume = () => Promise.resolve();
  close = () => Promise.resolve();
}

const REMOTE = 'https://media.example.com/a.mp3';

beforeEach(() => {
  createMediaElementSource.mockClear();
  Object.assign(window, {
    AudioContext: FakeAudioContext,
    // The waveform is not what these tests are about: its file never comes.
    fetch: () => new Promise(() => {}),
  });
  jest.spyOn(window.HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined);
});

afterEach(() => {
  jest.restoreAllMocks();
  delete (window as unknown as Record<string, unknown>).AudioContext;
  delete (window as unknown as Record<string, unknown>).fetch;
});

async function pressPlay(ui: React.ReactElement) {
  render(ui);
  await act(async () => {
    fireEvent.click(screen.getByLabelText('Play'));
  });
  expect(window.HTMLMediaElement.prototype.play).toHaveBeenCalledTimes(1);
  return createMediaElementSource.mock.calls.length > 0;
}

describe('Audio crossOrigin', () => {
  it('asks for CORS by default', () => {
    render(<Audio src={REMOTE} />);
    expect(document.querySelector('audio')).toHaveAttribute('crossorigin', 'anonymous');
  });

  it('leaves the attribute out with an empty string, so the file loads without CORS headers', () => {
    render(<Audio src={REMOTE} crossOrigin="" />);
    expect(document.querySelector('audio')).not.toHaveAttribute('crossorigin');
  });

  it('plays a remote file with no CORS outside the Web Audio graph', async () => {
    expect(await pressPlay(<Audio src={REMOTE} crossOrigin="" />)).toBe(false);
  });

  it.each([
    ['a remote file that asks for CORS', <Audio key="a" src={REMOTE} />],
    ['a file of the same origin', <Audio key="b" src="/a.mp3" crossOrigin="" />],
    ['a blob of the page', <Audio key="c" src="blob:http://localhost/1" crossOrigin="" />],
  ])('uses the graph for %s', async (_, ui) => {
    expect(await pressPlay(ui)).toBe(true);
  });
});
