// A soft two-note chime for the end of a focus session. Browsers only allow
// sound after a tap, so the audio context is opened when a session starts.
let audio: AudioContext | null = null

export function primeChime(): void {
  try {
    audio ??= new AudioContext()
    void audio.resume()
  } catch {
    // No audio here; the screen and vibration still say it.
  }
}

export function chime(): void {
  if (audio?.state !== 'running') return
  const start = audio.currentTime
  for (const [i, hz] of [523.25, 783.99].entries()) {
    const tone = audio.createOscillator()
    const volume = audio.createGain()
    const at = start + i * 0.22
    tone.frequency.value = hz
    volume.gain.setValueAtTime(0, at)
    volume.gain.linearRampToValueAtTime(0.16, at + 0.02)
    volume.gain.exponentialRampToValueAtTime(0.001, at + 1.6)
    tone.connect(volume).connect(audio.destination)
    tone.start(at)
    tone.stop(at + 1.7)
  }
}
