"""Transcribe local media to a new SRT for review in Reel. No network or provider."""
import argparse
import os
from pathlib import Path
import subprocess
import sys


def local_path(value):
    path = Path(value).expanduser()
    if "://" in str(value) or str(value).startswith(("//", "\\\\")):
        raise ValueError("Choose local files, not a URL or network share.")
    path = path.resolve()
    if os.name == "nt":
        import ctypes
        if str(path).startswith("\\\\") or ctypes.windll.kernel32.GetDriveTypeW(path.anchor) == 4:
            raise ValueError("Choose a local drive.")
    return path


def input_file(value):
    path = local_path(value)
    if not path.is_file():
        raise ValueError(f"Local file missing: {path.name}")
    return path


def stamp(cs):
    seconds, fraction = divmod(cs, 100)
    minutes, s = divmod(seconds, 60)
    h, m = divmod(minutes, 60)
    return f"{h:02d}:{m:02d}:{s:02d},{fraction * 10:03d}"


def as_srt(segments, samples):
    # The decoder returns segment times in centiseconds. Never invent word
    # boundaries or silently discard a collapsed / out-of-bounds segment.
    lines = []
    end = 0
    for segment in segments:
        text = " ".join(segment.text.split())
        if not text:
            continue
        if not (end <= segment.t0 < segment.t1 and segment.t1 * 160 <= samples):
            raise ValueError("Unusable speech timing. No partial transcript was saved.")
        end = segment.t1
        lines.append(f"{len(lines)+1}\n{stamp(segment.t0)} --> {stamp(end)}\n{text}")
    if not lines:
        raise ValueError("No speech detected.")
    return "\n\n".join(lines) + "\n"


def recognize(media, model_file, threads):
    import numpy as np
    from pywhispercpp.model import Model

    raw = subprocess.check_output([
        "ffmpeg", "-nostdin", "-v", "error", "-protocol_whitelist", "file,pipe",
        "-i", str(media), "-map", "0:a:0", "-ac", "1", "-ar", "16000",
        "-f", "f32le", "pipe:1",
    ])
    samples = np.frombuffer(raw, dtype="<f4").copy()
    if not samples.size or not np.any(samples):
        raise ValueError("No audible samples.")
    model = Model(str(model_file), n_threads=threads, no_context=True,
                  language="auto", translate=False, print_progress=False,
                  print_realtime=False, print_timestamps=False, print_special=False)
    segments = model.transcribe(samples, language="auto", no_context=True)
    return as_srt(segments, samples.size)


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("media", help="Local video or audio file")
    parser.add_argument("--model", required=True, help="Local multilingual whisper.cpp GGML file")
    parser.add_argument("--output", required=True, help="New .srt path")
    parser.add_argument("--threads", type=int, default=2, help="CPU threads (default 2)")
    args = parser.parse_args(argv)
    try:
        if args.threads < 1:
            raise ValueError("Choose a positive thread count.")
        media, model_file = input_file(args.media), input_file(args.model)
        out = local_path(args.output)
        if out.suffix.lower() != ".srt" or out.exists() or not out.parent.is_dir():
            raise ValueError("Choose a new .srt file in an existing local folder.")
        srt = recognize(media, model_file, args.threads)
        with out.open("x", encoding="utf-8", newline="\n") as stream:
            stream.write(srt)
        print(f"Saved {out.name}. Review the words against the recording before using them in Reel.")
    except (OSError, ValueError, ImportError, RuntimeError, subprocess.CalledProcessError) as error:
        parser.exit(1, f"Could not transcribe: {error}\n")


if __name__ == "__main__":
    main()
