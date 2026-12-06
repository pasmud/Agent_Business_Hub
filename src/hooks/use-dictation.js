import { useEffect, useRef, useState } from "react";

const errorMessages = {
  "not-allowed": "Allow microphone access in your browser to dictate.",
  "service-not-allowed": "This browser’s speech-recognition service is unavailable.",
  "audio-capture": "Connect a microphone to dictate.",
  network: "The browser couldn’t reach its speech-recognition service.",
  "no-speech": "No speech was detected. Tap the microphone to try again.",
};

const FINAL_RESULT_TIMEOUT_MS = 1500;
const MIC_NOISE_FLOOR = 0.004;
const MIC_SPEECH_RANGE = 0.076;
const RECOGNIZED_SPEECH_LEVEL = 0.4;

function finalWords(event) {
  return Array.from(event.results).slice(event.resultIndex)
    .filter((result) => result.isFinal).map((result) => result[0].transcript.trim()).filter(Boolean).join(" ");
}

// The analyser reads the live device signal locally through an unconnected output.
function watchMicrophoneLevel(onLevel) {
  const AudioContext = window.AudioContext ?? window.webkitAudioContext;
  if (!navigator.mediaDevices?.getUserMedia || !AudioContext) return;

  let closed = false;
  let input, context, interval;
  function close() {
    if (closed) return;
    closed = true;
    clearInterval(interval);
    input?.getTracks().forEach((track) => track.stop());
    if (context && context.state !== "closed") void context.close().catch(() => {});
  }

  void (async () => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (closed) {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }
      input = stream;
      context = new AudioContext();
      const analyser = context.createAnalyser();
      analyser.fftSize = 2048;
      context.createMediaStreamSource(input).connect(analyser);
      if (context.state === "suspended") void context.resume().catch(() => {});
      const samples = new Float32Array(analyser.fftSize);

      interval = setInterval(() => {
        if (context.state !== "running" || !input.active) {
          onLevel(0);
          return;
        }
        analyser.getFloatTimeDomainData(samples);
        let power = 0;
        for (const sample of samples) power += sample * sample;
        const rms = Math.sqrt(power / samples.length);
        // Compress the range so quiet voices still move the indicator.
        const strength = Math.max(0, (rms - MIC_NOISE_FLOOR) / MIC_SPEECH_RANGE);
        onLevel(Math.min(1, Math.sqrt(strength)));
      }, 32);
    } catch {
      close();
    }
  })();

  return close;
}

function releaseInput(session) {
  session.capturing = false;
  session.closeMeter?.();
  session.closeMeter = null;
}

export function useDictation(onText, onError, enabled) {
  const recognition = useRef(null);
  const voiceLevel = useRef(0);
  const [listening, setListening] = useState(false);
  const SpeechRecognition = window.SpeechRecognition ?? window.webkitSpeechRecognition;

  useEffect(() => {
    if (!enabled) setListening(false);
    return () => {
      const session = recognition.current;
      recognition.current = null;
      voiceLevel.current = 0;
      if (session) {
        releaseInput(session);
        session.speech.abort();
      }
    };
  }, [enabled]);

  function hideInput(session) {
    releaseInput(session);
    voiceLevel.current = 0;
    setListening(false);
  }

  function stop() {
    const session = recognition.current;
    if (!session || session.stopping) return;
    session.stopping = true;
    hideInput(session);
    try {
      session.speech.stop();
    } catch {
      recognition.current = null;
    }
  }

  function finish() {
    const session = recognition.current;
    if (!session) return;
    const { speech } = session;
    hideInput(session);

    return new Promise((resolve) => {
      const words = [];
      function complete() {
        clearTimeout(timeout);
        if (recognition.current === session) recognition.current = null;
        speech.onresult = null;
        speech.onend = null;
        resolve(words.join(" "));
      }
      function abort() {
        const active = recognition.current === session;
        complete();
        if (active) speech.abort();
      }

      // Give the browser time to return the last phrase after it stops capturing.
      const timeout = setTimeout(abort, FINAL_RESULT_TIMEOUT_MS);
      speech.onresult = (event) => {
        if (recognition.current !== session) return;
        const text = finalWords(event);
        if (text) words.push(text);
      };
      speech.onend = complete;
      if (session.stopping) return;
      session.stopping = true;
      try {
        speech.stop();
      } catch {
        abort();
      }
    });
  }

  function toggle() {
    if (recognition.current) return stop();
    if (!enabled || !SpeechRecognition) return;
    const speech = new SpeechRecognition();
    const session = { speech, capturing: true, stopping: false, closeMeter: null };
    let measuredLevel = 0;
    let speaking = false;

    function updateLevel() {
      if (recognition.current === session && session.capturing) {
        // Recognition can detect speech even when the separate meter reads silence.
        voiceLevel.current = Math.max(measuredLevel, speaking ? RECOGNIZED_SPEECH_LEVEL : 0);
      }
    }

    speech.lang = navigator.language;
    speech.continuous = true;
    speech.onaudiostart = () => {
      if (recognition.current !== session || !session.capturing || session.closeMeter) return;
      session.closeMeter = watchMicrophoneLevel((level) => {
        measuredLevel = level;
        updateLevel();
      });
    };
    speech.onspeechstart = () => { speaking = true; updateLevel(); };
    speech.onspeechend = () => { speaking = false; updateLevel(); };
    speech.onaudioend = () => {
      if (recognition.current === session) hideInput(session);
    };
    speech.onresult = (event) => {
      if (recognition.current !== session) return;
      const words = finalWords(event);
      if (words) onText(words);
    };
    speech.onerror = (event) => {
      if (recognition.current !== session) return;
      hideInput(session);
      if (event.error !== "aborted") onError(errorMessages[event.error] ?? "The browser couldn’t transcribe the audio.");
    };
    speech.onend = () => {
      if (recognition.current === session) {
        recognition.current = null;
        hideInput(session);
      }
    };
    recognition.current = session;
    setListening(true);
    try {
      speech.start();
    } catch {
      recognition.current = null;
      hideInput(session);
      onError("The browser couldn’t start dictation.");
    }
  }

  return { available: Boolean(SpeechRecognition), listening, voiceLevel, toggle, finish };
}
