# Beatmatching / energy on iOS — proposal

Status: **proposal only, not implemented.**

## Background

The wavy progress bar speed is driven by per-song-normalized local
energy (`waveSpeedAtEnergyPosition` in `waveMath.ts`), falling back to
the 0.7–3 oscillation when no energy series is stored.

Data sources today, both Android-only:

- **Beats** — `setNoxBeats` (this directory's `beatmatching.ts`) calls
  the native TarsosDSP beat tracker and persists timestamps in the
  `song-beat-table.beat` column. Guarded by `isAndroid`.
- **Energy** — per-second RMS computed natively in the same decode
  pass (`calcBeatEnergyFromFile`, see `BeatRoot.kt`), persisted in the
  `song-beat-table.energy` column and read via `getSongEnergy`.

On iOS neither runs, so songs play with the oscillating speed and
beat-matched crossfade is unavailable.

## What's available on iOS today

- **FFmpegKit is already linked**: `ffmpeg-kit-ios-audio` +
  `ffmpeg-kit-react-native/audio` (`ios/Podfile:27-28`), the same fork
  used on Android.
- **`probeLoudness` already runs cross-platform**: the `astats` lavfi
  probe in `ffmpeg.ts` (`probeLoudness`, `Peak_level` per 1s frame) has
  no `isAndroid` guard, and `setNoxSkipSilence` calls it on all
  platforms from `Cache.ts`. Per-second levels via FFprobeKit are a
  proven path in this app.
- **No iOS `NativeNoxModule` implementation exists** — no Swift/ObjC
  impl under `ios/` (only generated code under `build/`). Beats/onset
  detection simply doesn't run on iOS.

## Option 1 (recommended): ffmpeg RMS on iOS

Mirror what Android stores, using the probe that already exists:

1. Add `probeEnergy(path)` next to `probeLoudness` in `ffmpeg.ts`:
   same `amovie + asetnsamples=44100, astats` graph, reading
   `lavfi.astats.Overall.RMS_level` instead of `Peak_level`. That
   yields one dB value per second — convert back to linear
   (`10^(dB/20)`) so the stored format is **identical** to Android's
   per-second RMS array.
2. Store it through a small `setSongEnergy(songcid, energies)` upsert
   that writes only the `energy` column (inserting `beat='[]'` to
   satisfy the NOT NULL column on iOS where no beats exist;
   `planBeatCrossfade` already returns null on empty beats, so
   crossfade behavior is unchanged).
3. Call it from `Cache.ts` alongside `setNoxSkipSilence` /
   `setNoxBeats`, gated on `getSongEnergy(song.id) === undefined` —
   one decode pass per song, once, then DB-cached like everything
   else.
4. Optional later optimization: piggyback on the `skipSilence` pass —
   one `astats` session can emit both `Peak_level` and `RMS_level`,
   so energy would be free whenever that setting is on.

Cons: one extra full decode per song (same cost class as the existing
loudness/skip-silence probes), and `astats` availability in the
`ffmpeg-kit-ios-audio` build should be verified on-device (it's a
standard audio filter, so it should be there).

No `waveMath` changes needed: iOS feeds the same `energies` prop →
`waveSpeedAtEnergyPosition`.

## Option 2: native iOS with AVFoundation + Accelerate

A faithful equivalent of the Android pass is short in Swift —
energy-only does **not** need a TarsosDSP port (that's only for
onset/beat tracking):

```swift
let file = try AVAudioFile(forReading: url)          // decode to float PCM
while let buffer = /* 1-second AVAudioPCMBuffer */ {
    var rms: Float = 0
    vDSP_rmsq(buffer.floatChannelData![0], 1, &rms, vDSP_Length(buffer.frameCapacity))
    energies.append(Double(rms))
}
```

`vDSP_rmsq` is hardware-accelerated and this is ~40 lines. But the
catch: there's no existing iOS TurboModule impl to attach it to. The
codegen spec (`specs/NativeNoxModule.ts`) declares ~15 methods; a new
iOS impl must conform to the whole generated protocol (stubs for
everything else). Plus `AVAudioFile` rejects some containers/codecs
ffmpeg handles fine — a real risk with Bilibili/YTM cached files.
Worth it only if iOS beat detection is also planned, which is a much
bigger project than RMS.

## Recommendation

Do Option 1 for iOS energy only (ffmpeg `RMS_level` → existing
`energy` column → existing `waveSpeedAtEnergyPosition`). Keep
Android's native zero-cost tap in the beat pass. Revisit a native
iOS module only if/when iOS beats are wanted.
