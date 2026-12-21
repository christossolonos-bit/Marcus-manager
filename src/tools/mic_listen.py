"""PC microphone -> text, for the page's hands-free mode.

Listens to the default Windows microphone (so it keeps hearing Chris whichever window is in front and while an
agent is busy), cuts the sound into sentences by loudness, and turns each sentence into text:
  1. NVIDIA Nemotron ASR (free trial at build.nvidia.com, over gRPC) when NVIDIA has it running,
  2. faster-whisper on the graphics card otherwise (about a tenth of a second a sentence).
Talks to the server with one JSON object per line on stdout; stdin lines "pause" / "resume" / "quit".
"""
import json, os, queue, sys, threading, time

import numpy as np
import sounddevice as sd

RATE = 16000
BLOCK = 480                      # 30 ms
PRE_ROLL = 10                    # blocks kept from before the voice started (300 ms)
END_SILENCE = float(os.environ.get('MIC_END_SEC', '0.9'))
MAX_SEC = 30
MIN_SEC = 0.35
NEMOTRON_ID = os.environ.get('MIC_NEMOTRON_ID', 'bb0837de-8c7b-481f-9ec8-ef5663e9c1fa')
WHISPER = os.environ.get('MIC_WHISPER', 'small.en')
PHANTOM = {'thank you.', 'thank you', 'thanks for watching!', 'thanks for watching.', 'you', 'bye.', 'bye', '.', ''}


def say(**obj):
    sys.stdout.write(json.dumps(obj) + '\n'); sys.stdout.flush()


# ---------------- speech -> text ----------------
nemotron = None
nemotron_rest_until = 0.0
whisper = None


def load_nemotron():
    global nemotron
    key = os.environ.get('NVIDIA_API_KEY', '')
    if not key or os.environ.get('MIC_NEMOTRON', 'on') == 'off':
        return
    try:
        import riva.client
        auth = riva.client.Auth(uri='grpc.nvcf.nvidia.com:443', use_ssl=True,
                                metadata_args=[['function-id', NEMOTRON_ID], ['authorization', 'Bearer ' + key]])
        nemotron = riva.client.ASRService(auth)
    except Exception as e:  # not installed: the graphics card does it all
        say(note='Nemotron ASR not available: ' + str(e)[:120])


def load_whisper():
    global whisper
    from faster_whisper import WhisperModel
    for dev, ct in (('cuda', 'float16'), ('cpu', 'int8')):
        try:
            whisper = WhisperModel(WHISPER, device=dev, compute_type=ct)
            return dev
        except Exception:
            continue
    return None


def by_nemotron(pcm):
    """Nemotron ASR, given at most 3 seconds; it rests 30 minutes after a failure (no worker running at NVIDIA)."""
    global nemotron_rest_until
    import riva.client
    out = {}

    def run():
        try:
            cfg = riva.client.RecognitionConfig(encoding=riva.client.AudioEncoding.LINEAR_PCM, sample_rate_hertz=RATE,
                                                audio_channel_count=1, language_code='en-US', max_alternatives=1,
                                                enable_automatic_punctuation=True)
            r = nemotron.offline_recognize(pcm.tobytes(), cfg)
            out['text'] = ' '.join(x.alternatives[0].transcript.strip() for x in r.results if x.alternatives)
        except Exception as e:
            out['error'] = str(e).split('details = ')[-1][:120]
    t = threading.Thread(target=run, daemon=True); t.start(); t.join(3)
    if 'text' in out:
        return out['text']
    nemotron_rest_until = time.time() + 1800
    say(note='Nemotron ASR is not answering (' + out.get('error', 'too slow') + '); using the graphics card for 30 minutes')
    return None


def by_whisper(pcm):
    segs, _ = whisper.transcribe(pcm.astype(np.float32) / 32768, language='en', beam_size=1, vad_filter=False,
                                 condition_on_previous_text=False)
    return ' '.join(s.text.strip() for s in segs)


def transcribe(pcm):
    t = time.time()
    # a quiet microphone: turn the sentence up (at most 30 times) so the speech models hear it clearly
    peak = int(np.abs(pcm.astype(np.int32)).max()) or 1
    if peak < 16000:
        pcm = np.clip(pcm.astype(np.float32) * min(30.0, 16000 / peak), -32768, 32767).astype(np.int16)
    text, via = None, 'nemotron'
    if nemotron and time.time() >= nemotron_rest_until:
        text = by_nemotron(pcm)
    if text is None:
        text, via = by_whisper(pcm), 'gpu'
    text = ' '.join(text.split())
    if text.lower() in PHANTOM:
        return
    say(text=text, via=via, ms=int((time.time() - t) * 1000), sec=round(len(pcm) / RATE, 1))


# ---------------- listening ----------------
def main():
    load_nemotron()
    dev = load_whisper()
    if not dev and not nemotron:
        say(error='No speech model could load (faster-whisper missing?)'); return
    blocks = queue.Queue()
    paused = threading.Event()

    def commands():
        for line in sys.stdin:
            c = line.strip()
            if c == 'pause': paused.set()
            elif c == 'resume': paused.clear()
            elif c == 'quit': os._exit(0)
        os._exit(0)  # the server went away
    threading.Thread(target=commands, daemon=True).start()

    work = queue.Queue()
    def worker():
        while True:
            pcm = work.get()
            try:
                transcribe(pcm)
            except Exception as e:  # one bad sentence must not stop the listening
                say(note='could not turn that into text: ' + str(e)[:120], speaking=False)
    threading.Thread(target=worker, daemon=True).start()

    test = os.environ.get('MIC_TEST_WAV')  # for testing: a 16 kHz mono WAV plays as if spoken, then silence
    if test:
        import wave
        def feed():
            with wave.open(test) as w:
                data = np.frombuffer(w.readframes(w.getnframes()), dtype=np.int16)
            time.sleep(float(os.environ.get('MIC_TEST_DELAY', '1')))
            while True:
                for i in range(0, len(data), BLOCK):
                    blocks.put(data[i:i + BLOCK]); time.sleep(BLOCK / RATE)
                for _ in range(int(3 * RATE / BLOCK)):
                    blocks.put(np.zeros(BLOCK, dtype=np.int16)); time.sleep(BLOCK / RATE)
                if os.environ.get('MIC_TEST_ONCE'): break
        threading.Thread(target=feed, daemon=True).start()
        say(ready=True, device='test recording', gpu=dev == 'cuda', nemotron=bool(nemotron))
    try:
        if test: raise StopIteration
        stream = sd.InputStream(samplerate=RATE, channels=1, dtype='int16', blocksize=BLOCK,
                                callback=lambda data, n, t, s: blocks.put(data[:, 0].copy()))
        stream.start()
    except StopIteration:
        pass
    except Exception as e:
        say(error='Could not open the microphone: ' + str(e)[:160]); return
    else:
        name = sd.query_devices(kind='input')['name']
        say(ready=True, device=name, gpu=dev == 'cuda', nemotron=bool(nemotron))

    floor = 0.001                 # background noise level, learned as it goes
    MIN_LEVEL = float(os.environ.get('MIC_MIN_LEVEL', '0.003'))  # quiet headsets (and noise gates) sit far below 0.01
    pre, cur, quiet, talking = [], [], 0, False
    while True:
        b = blocks.get()
        if paused.is_set():
            pre, cur, talking = [], [], False; continue
        rms = float(np.sqrt(np.mean((b.astype(np.float32) / 32768) ** 2)))
        loud = rms > max(floor * 4.0, MIN_LEVEL)
        if not talking:
            floor = floor * 0.98 + rms * 0.02 if not loud else floor
            pre.append(b); pre = pre[-PRE_ROLL:]
            if loud:
                talking, cur, quiet = True, list(pre), 0
            continue
        cur.append(b)
        quiet = 0 if loud else quiet + 1
        if len(cur) == PRE_ROLL + 5:
            say(speaking=True)
        sec = len(cur) * BLOCK / RATE
        if quiet * BLOCK / RATE >= END_SILENCE or sec >= MAX_SEC:
            talking = False
            voiced = sec - quiet * BLOCK / RATE
            if voiced - PRE_ROLL * BLOCK / RATE >= MIN_SEC:
                work.put(np.concatenate(cur))
            else:
                say(speaking=False)
            pre, cur = [], []


if __name__ == '__main__':
    main()
