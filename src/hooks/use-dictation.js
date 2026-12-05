import { useEffect, useRef, useState } from "react";

const errorMessages = {
  "not-allowed": "Allow microphone access in your browser to dictate.",
  "service-not-allowed": "This browser’s speech-recognition service is unavailable.",
  "audio-capture": "Connect a microphone to dictate.",
  network: "The browser couldn’t reach its speech-recognition service.",
  "no-speech": "No speech was detected. Tap the microphone to try again.",
};

export function useDictation(onText, onError) {
  const recognition = useRef(null);
  const [listening, setListening] = useState(false);
  const SpeechRecognition = window.SpeechRecognition ?? window.webkitSpeechRecognition;
  useEffect(() => () => {
    const current = recognition.current;
    recognition.current = null;
    current?.abort();
  }, []);

  function stop() {
    recognition.current?.stop();
  }

  function toggle() {
    if (recognition.current) return stop();
    if (!SpeechRecognition) return;
    const speech = new SpeechRecognition();
    speech.lang = navigator.language;
    speech.continuous = true;
    speech.onresult = (event) => {
      if (recognition.current !== speech) return;
      const words = Array.from(event.results).slice(event.resultIndex)
        .filter((result) => result.isFinal).map((result) => result[0].transcript.trim()).filter(Boolean).join(" ");
      if (words) onText(words);
    };
    speech.onerror = (event) => {
      if (recognition.current === speech && event.error !== "aborted") {
        onError(errorMessages[event.error] ?? "The browser couldn’t transcribe the audio.");
      }
    };
    speech.onend = () => {
      if (recognition.current === speech) {
        recognition.current = null;
        setListening(false);
      }
    };
    try {
      recognition.current = speech;
      speech.start();
      setListening(true);
    } catch {
      recognition.current = null;
      onError("The browser couldn’t start dictation.");
    }
  }

  return { available: Boolean(SpeechRecognition), listening, toggle };
}
