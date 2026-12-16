package com.nativenoxmodule.dsp

import be.tarsos.dsp.AudioDispatcher
import be.tarsos.dsp.AudioEvent
import be.tarsos.dsp.AudioProcessor
import be.tarsos.dsp.beatroot.BeatRootOnsetEventHandler
import be.tarsos.dsp.onsets.ComplexOnsetDetector
import timber.log.Timber
import kotlin.math.sqrt

const val SAMPLE_RATE = 22050
const val BUFFER_SIZE = 1024
const val BUFFER_OVERLAP = BUFFER_SIZE / 2

/** One RMS value per second of audio (linear amplitude, nominally 0..1),
 *  index i covering [i, i+1) seconds. Accumulated over the non-overlap
 *  portion of each buffer (BUFFER_OVERLAP samples are repeated from the
 *  previous buffer), so every emitted value averages ~SAMPLE_RATE fresh
 *  samples. The tail second is flushed by processingFinished(). */
private class RmsEnergyProcessor(private val out: MutableList<Double>) : AudioProcessor {
    private var sumSq = 0.0
    private var n = 0

    override fun process(audioEvent: AudioEvent): Boolean {
        val buf = audioEvent.floatBuffer
        val start = minOf(audioEvent.overlap, buf.size)
        for (i in start until buf.size) {
            val s = buf[i].toDouble()
            sumSq += s * s
            n++
        }
        if (n >= SAMPLE_RATE) {
            out.add(sqrt(sumSq / n))
            sumSq = 0.0
            n = 0
        }
        return true
    }

    override fun processingFinished() {
        if (n > 0) {
            out.add(sqrt(sumSq / n))
            sumSq = 0.0
            n = 0
        }
    }
}

data class BeatEnergyResult(
    val beats: ArrayList<Double>,
    /** Per-second RMS energy, index = second (see RmsEnergyProcessor). */
    val energies: ArrayList<Double>,
)

// https://github.com/musicretrieval/BeatsBear/blob/b4ddfc8dcc354d0df8f4e1f5a97b6b3edc389efa/app/src/main/java/com/musicretrieval/beatsbear/Activities/MainActivity.java#L414
// https://github.com/JorenSix/TarsosDSP/blob/052f429ecd0091103cdeaa495e3f3bb46542f8dd/examples/src/main/java/be/tarsos/dsp/example/cli/feature_extractor/BeatExtractor.java#L4

/** Beat tracking and per-second RMS energy in a single decode pass over
 *  the dispatcher: the onset detector and the RMS accumulator both tap
 *  the same PCM stream. */
fun beatEnergy(dispatcher: AudioDispatcher): BeatEnergyResult {
    val onsetList = ArrayList<Double>()
    val energies = ArrayList<Double>()
    try {
        // HACK: i have no idea what these means
        val detector = ComplexOnsetDetector(BUFFER_SIZE)
        val handler = BeatRootOnsetEventHandler()
        detector.setHandler(handler)

        dispatcher.addAudioProcessor(detector)
        dispatcher.addAudioProcessor(RmsEnergyProcessor(energies))
        dispatcher.run()

        handler.trackBeats { time, salience ->
            // salience is ignored because this is always -1
            onsetList.add(time)
        }
    } catch (e: Exception) {
        Timber.tag("APM").e("beats error! $e")
    }
    return BeatEnergyResult(onsetList, energies)
}

fun beatRoot(dispatcher: AudioDispatcher): ArrayList<Double> =
    beatEnergy(dispatcher).beats
