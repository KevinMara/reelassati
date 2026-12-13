"""Offline regression tests. No model or library download is required."""
import contextlib
import importlib.util
import io
from pathlib import Path
import tempfile
from types import SimpleNamespace
import unittest
from unittest.mock import patch

spec = importlib.util.spec_from_file_location("dialogue", Path(__file__).with_name("local-dialogue.py"))
dialogue = importlib.util.module_from_spec(spec)
spec.loader.exec_module(dialogue)


def cue(start, end, text):
    return SimpleNamespace(t0=start, t1=end, text=text)


class LocalDialogueTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.directory = Path(temp.name)
        self.media = self.directory / "source.mp4"
        self.model = self.directory / "speech.bin"
        self.out = self.directory / "dialogue.srt"
        self.media.touch()
        self.model.touch()
        self.argv = [str(self.media), "--model", str(self.model), "--output", str(self.out)]

    def test_srt_keeps_segment_clock_and_utf8(self):
        segments = [cue(0, 38, " È già"), cue(38, 122, "  qui.  \n Bene. ")]
        srt = dialogue.as_srt(segments, 2 * 16000)
        self.assertEqual(srt, "1\n00:00:00,000 --> 00:00:00,380\nÈ già\n\n"
                              "2\n00:00:00,380 --> 00:00:01,220\nqui. Bene.\n")
        self.assertEqual(dialogue.stamp(360001), "01:00:00,010")

    def test_refuses_partial_and_unsound_timing(self):
        for segments in ([], [cue(10, 10, "A")], [cue(-3, 10, "A")],
                         [cue(0, 12, "A"), cue(11, 30, "B")], [cue(0, 101, "A")]):
            with self.assertRaises(ValueError):
                dialogue.as_srt(segments, 16000)

    def test_offline_inputs_and_exclusive_output(self):
        with patch.object(dialogue, "recognize") as recognize, contextlib.redirect_stderr(io.StringIO()):
            for i, bad in [
                (0, "https://example.invalid/video.mp4"), (0, "//fileserver/media"),
                (2, "large-v3-turbo"), (2, "https://example.invalid/model.bin"),
                (4, "https://example.invalid/words.srt"), (4, str(self.media)),
            ]:
                args = self.argv.copy()
                args[i] = bad
                with self.assertRaises(SystemExit):
                    dialogue.main(args)
            self.out.write_text("KEEP", encoding="utf-8")
            with self.assertRaises(SystemExit):
                dialogue.main(self.argv)
            self.assertEqual(self.out.read_text(encoding="utf-8"), "KEEP")
            recognize.assert_not_called()

    def test_writes_a_new_file_without_overwrite(self):
        srt = dialogue.as_srt([cue(0, 30, "Bienvenue à tous.")], 16000)
        with patch.object(dialogue, "recognize", return_value=srt) as call, contextlib.redirect_stdout(io.StringIO()):
            dialogue.main(self.argv)
            call.assert_called_once_with(self.media.resolve(), self.model.resolve(), 2)
        self.assertEqual(self.out.read_bytes(), srt.encode("utf-8"))


if __name__ == "__main__":
    unittest.main()
