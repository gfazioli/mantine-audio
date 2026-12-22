# Mantine Audio Component

<img alt="Mantine Audio" src="https://mantine-extensions.vercel.app/images/mantine-audio.jpeg" />

<div align="center">

  [![NPM version](https://img.shields.io/npm/v/%40gfazioli%2Fmantine-audio?style=for-the-badge)](https://www.npmjs.com/package/@gfazioli/mantine-audio)
  [![NPM Downloads](https://img.shields.io/npm/dm/%40gfazioli%2Fmantine-audio?style=for-the-badge)](https://www.npmjs.com/package/@gfazioli/mantine-audio)
  [![NPM Downloads](https://img.shields.io/npm/dy/%40gfazioli%2Fmantine-audio?style=for-the-badge&label=%20&color=f90)](https://www.npmjs.com/package/@gfazioli/mantine-audio)
  ![NPM License](https://img.shields.io/npm/l/%40gfazioli%2Fmantine-audio?style=for-the-badge)

---

[<kbd> <br/> ❤️ If this component has been useful to you or your team, please consider becoming a sponsor <br/> </kbd>](https://github.com/sponsors/gfazioli?o=esc)  

</div>

<div align="center">
  <p><img src="https://raw.githubusercontent.com/gfazioli/gfazioli/master/glancecard/mantine-audio.svg" width="880" alt="mantine-audio at a glance, refreshed daily: commits, releases, stars, issues and pull requests, a year of commit activity, the weekly rhythm, languages, latest commits and releases, contributors" /><br>
  <sub>Made with <a href="https://github.com/gfazioli/glancecard">glancecard</a> · refreshed daily</sub></p>
</div>

## Overview

This component is built on top of the [Mantine](https://mantine.dev/) library.

The [Mantine Audio](https://gfazioli.github.io/mantine-audio/) component is a Mantine-native audio player for React with **waveform visualisation** and a **live spectrum analyser**, built on the Web Audio API. It ships as three layers in a single package: a polished default `<Audio />` with four variants, a fully composable compound API (ten sub-components you can reorder and restyle), and a fully headless `useAudio` hook to build 100% custom UIs.

## Video tutorial

[![Add an audio player to your page | Mantine Extensions Tutorial 13](https://i.ytimg.com/vi/ywZqxhiwIhw/maxresdefault.jpg)](https://www.youtube.com/watch?v=ywZqxhiwIhw)

**Add an audio player to your page** (2:15): install Audio, get a whole player from one src, draw the file with Audio.Waveform and click it to seek, watch Audio.Spectrum move with the sound, add a caption file with tracks and Audio.Captions, drive the player from the keyboard, and build your own control bar, with color and variant for the look. More in the [Mantine Extensions Tutorials](https://www.youtube.com/playlist?list=PLdYqZHmBU1Bk) playlist.

## Features

- 🎧 **Drop-in player** — `<Audio src="…" />` and you have a styled, accessible audio player
- 🧩 **Compound API** — 10 sub-components (`Audio.PlayButton`, `Audio.Timeline`, `Audio.Waveform`, `Audio.Spectrum`, `Audio.VolumeSlider`, `Audio.SpeedControl`, …) reorderable and re-styleable
- 🪝 **Headless `useAudio` hook** — 16 state values + 12 actions for fully custom UIs
- 🌊 **Waveform visualisation** — peaks decoded via Web Audio + click/drag to seek, 60fps playhead tracking via RAF
- 🎚️ **Live spectrum analyser** — `AnalyserNode` driven, solid or gradient bars, optional mirror
- 🔀 **Multiple `<source>` support** — `sources={[…]}` for codec / format / media-query fallbacks + `fallbackSrc` for runtime errors
- 🎛️ **5 sizes × 4 variants** — `xs/sm/md/lg/xl` × `overlay/minimal/floating/bordered` (all CSS-driven via data attributes)
- 🌅 **`asBackground` preset** — turn the same player into a hero / section ambient track in one line
- 🎚️ **Scrub-with-sound** — optional `scrubSound` lets the user hear snippets while dragging (Audacity / iTunes style)
- ⌨️ **Keyboard shortcuts** — Space, J/K/L, ←/→, ↑/↓, M, > / <
- 🎨 **Full Styles API** — `classNames`, `styles`, `vars`, `unstyled`, theme-aware out of the box
- 📦 **TypeScript** — strict types, every prop documented

> [!note]
>
> → [Demo and Documentation](https://gfazioli.github.io/mantine-audio/) → [More Mantine Components](https://mantine-extensions.vercel.app/)

## Installation

```sh
npm install @gfazioli/mantine-audio @tabler/icons-react
```

or

```sh
yarn add @gfazioli/mantine-audio @tabler/icons-react
```

After installation import package styles at the root of your application:

```tsx
import '@gfazioli/mantine-audio/styles.css';
```

## Usage

```tsx
import { Audio } from '@gfazioli/mantine-audio';

function Demo() {
  return <Audio src="/track.mp3" />;
}
```

Compound layout with waveform on top and a custom skip button:

```tsx
<Audio src="/track.mp3">
  <Audio.Waveform height={80} />
  <Audio.Controls>
    <Audio.SkipButton seconds={-15} />
    <Audio.PlayButton />
    <Audio.SkipButton seconds={15} />
    <Audio.Timeline />
    <Audio.TimeDisplay />
    <Audio.MuteButton />
    <Audio.VolumeSlider />
    <Audio.SpeedControl />
  </Audio.Controls>
</Audio>
```

Headless usage with the `useAudio` hook:

```tsx
import { useAudio } from '@gfazioli/mantine-audio';

function MyPlayer() {
  const { playing, currentTime, duration, peaks, analyser, toggle, audioRef } = useAudio({
    src: '/track.mp3',
  });

  return (
    <div>
      <audio ref={audioRef} crossOrigin="anonymous" />
      <button onClick={toggle}>{playing ? 'Pause' : 'Play'}</button>
      <span>{currentTime.toFixed(1)} / {duration.toFixed(1)}</span>
    </div>
  );
}
```

## Sponsor

<div align="center">

[<kbd> <br/> ❤️ If this component has been useful to you or your team, please consider becoming a sponsor <br/> </kbd>](https://github.com/sponsors/gfazioli?o=esc)

</div>

Your support helps me:

- Keep the project actively maintained with timely bug fixes and security updates	
- Add new features, improve performance, and refine the developer experience	
- Expand test coverage and documentation for smoother adoption	
- Ensure long‑term sustainability without relying on ad hoc free time	
- Prioritize community requests and roadmap items that matter most

Open source thrives when those who benefit can give back—even a small monthly contribution makes a real difference. Sponsorships help cover maintenance time, infrastructure, and the countless invisible tasks that keep a project healthy.

Your help truly matters.

💚 [Become a sponsor](https://github.com/sponsors/gfazioli?o=esc) today and help me keep this project reliable, up‑to‑date, and growing for everyone.
