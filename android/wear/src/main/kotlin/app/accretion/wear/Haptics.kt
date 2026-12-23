package app.accretion.wear

import android.content.Context
import android.os.Build
import android.os.CombinedVibration
import android.os.VibrationAttributes
import android.os.VibrationEffect
import android.os.Vibrator
import android.os.VibratorManager
import androidx.core.content.getSystemService
import app.accretion.core.Feel

/** The timer's end. Long enough to notice while meditating, gentle enough not to jump. */
internal val TIMES_UP = longArrayOf(0, 260, 180, 260, 180, 520)

class Haptics(private val context: Context) {
    fun feel(feel: Feel) = when (feel) {
        Feel.TICK -> play(VibrationEffect.createPredefined(VibrationEffect.EFFECT_TICK))
        Feel.LOG -> play(VibrationEffect.createPredefined(VibrationEffect.EFFECT_CLICK))
        Feel.FULL -> play(VibrationEffect.createWaveform(longArrayOf(0, 18, 60, 34), -1))
        // The end of the way is where the clicks stop.
        Feel.NO -> Unit
    }

    fun timesUp() = play(VibrationEffect.createWaveform(TIMES_UP, -1), alarm = true)

    @Suppress("DEPRECATION")
    private fun play(effect: VibrationEffect, alarm: Boolean = false) {
        // Touch follows the wearer's setting for vibration on touch.
        val usage = if (alarm) VibrationAttributes.USAGE_ALARM else VibrationAttributes.USAGE_TOUCH
        when {
            Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU -> context.getSystemService<Vibrator>()?.vibrate(effect, VibrationAttributes.createForUsage(usage))
            Build.VERSION.SDK_INT >= Build.VERSION_CODES.S ->
                context.getSystemService<VibratorManager>()?.vibrate(CombinedVibration.createParallel(effect), VibrationAttributes.createForUsage(usage))
            else -> context.getSystemService<Vibrator>()?.vibrate(effect)
        }
    }
}
