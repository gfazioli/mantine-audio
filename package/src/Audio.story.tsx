import { Stack, Text } from '@mantine/core';
import React, { useMemo } from 'react';
import { Audio } from './Audio';

const SAMPLE_URL = 'https://www.soundhelix.com/examples/mp3/SoundHelix-Song-1.mp3';

export default {
  title: 'Components/Audio',
};

export function Default() {
  return (
    <Stack maw={520} gap="md">
      <Text fw={600}>Default player</Text>
      <Audio src={SAMPLE_URL} />
    </Stack>
  );
}

export function Variants() {
  return (
    <Stack maw={520} gap="lg">
      <div>
        <Text fw={600} mb={6}>
          overlay
        </Text>
        <Audio src={SAMPLE_URL} variant="overlay" />
      </div>
      <div>
        <Text fw={600} mb={6}>
          bordered
        </Text>
        <Audio src={SAMPLE_URL} variant="bordered" />
      </div>
      <div>
        <Text fw={600} mb={6}>
          floating
        </Text>
        <Audio src={SAMPLE_URL} variant="floating" />
      </div>
      <div>
        <Text fw={600} mb={6}>
          minimal
        </Text>
        <Audio src={SAMPLE_URL} variant="minimal" />
      </div>
    </Stack>
  );
}

export function WithWaveform() {
  return (
    <Stack maw={520} gap="md">
      <Text fw={600}>Player with waveform on top</Text>
      <Audio src={SAMPLE_URL} variant="floating">
        <Audio.Waveform />
        <Audio.Controls />
      </Audio>
    </Stack>
  );
}

export function WithSpectrum() {
  return (
    <Stack maw={520} gap="md">
      <Text fw={600}>Player with live spectrum analyser</Text>
      <Audio src={SAMPLE_URL} variant="floating">
        <Audio.Spectrum barCount={48} colorMode="gradient" />
        <Audio.Controls />
      </Audio>
    </Stack>
  );
}

/** The server of this file sends no CORS headers: the defaults cannot load it, `crossOrigin=""` can. */
export function RemoteWithoutCors() {
  return (
    <Stack maw={520} gap="lg">
      <div>
        <Text fw={600} mb={6}>
          crossOrigin="" plays the file, with no waveform and no spectrum
        </Text>
        <Audio src={SAMPLE_URL} crossOrigin="" variant="floating">
          <Audio.Waveform />
          <Audio.Spectrum />
          <Audio.Controls />
        </Audio>
      </div>
      <div>
        <Text fw={600} mb={6}>
          The default does not load it
        </Text>
        <Audio src={SAMPLE_URL} variant="floating" />
      </div>
    </Stack>
  );
}

const CUES = `WEBVTT

00:01.000 --> 00:03.000
A line that comes

00:05.000 --> 00:07.000
and one more, after two seconds of nothing

00:09.000 --> 00:59.000
The controls below have not moved`;

/** Press play: a cue comes and goes, and with `keepSpace` the controls below stay where they are. */
export function CaptionsKeepSpace() {
  const src = useMemo(() => URL.createObjectURL(new Blob([CUES], { type: 'text/vtt' })), []);
  return (
    <Stack maw={520} gap="lg">
      {(['xs', 'md', 'xl'] as const).map((size) => (
        <Audio
          key={size}
          src={SAMPLE_URL}
          crossOrigin=""
          size={size}
          variant="bordered"
          tracks={[{ src, srcLang: 'en', label: 'English', default: true }]}
        >
          <Audio.Captions keepSpace />
          <Audio.Controls />
        </Audio>
      ))}
    </Stack>
  );
}
