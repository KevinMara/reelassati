# Review dialogue before an Auto-edit

Use this optional tool when the local browser transcript changes the speaker's words or merges a number range. It transcribes the first audio stream on your own computer. It writes one new SRT file, leaves the input alone and never starts Reel or an online edit.

## One-time setup

Use Python 3.11 with NumPy, FFmpeg on the executable search path, and pywhispercpp. A project-independent virtual environment keeps the dependency out of the web build. For example, on Windows use a local folder outside this checkout.

```powershell
$envPath = Join-Path $HOME "reel-local-dialogue"
py -3.11 -m venv $envPath
$python = Join-Path $envPath "Scripts/python.exe"
& $python -m pip install numpy pywhispercpp==1.5.1
```

Setup requires package downloads unless you already have them locally. Choose a trusted multilingual whisper.cpp model file on a local disk. The tested [Whisper large-v3-turbo q5_0 model](https://huggingface.co/ggerganov/whisper.cpp/blob/5359861c739e955e79d9a303bcbc70fb988958b1/ggml-large-v3-turbo-q5_0.bin) is 574,041,195 bytes. Its SHA-256 is `394221709cd5ad1f40c46e6031ca61bce88931e6e088c188294c6d5a55ffa7e2`. Keep the model and personal recordings outside the repository. The command accepts existing local files only. It does not retrieve models.

## Create and check the file

From the checkout, replace the example paths with your own paths.

```powershell
$model = Join-Path $envPath "ggml-large-v3-turbo-q5_0.bin"
Get-FileHash -Algorithm SHA256 $model
& $python scripts/local-dialogue.py "D:/Recordings/Interview.mp4" --model $model --output "D:/Recordings/Interview.srt"
```

The default is two CPU threads. Use `--threads` to change this. Allow several minutes on a laptop. The tool detects the language and supplies no initial words. The file contains estimated sentence times. Check the first and last words, names, negations, and any quantities against the original. Correct any errors before using the file. An existing output filename is never overwritten.

## Use the wording in the editor

1. Open a single video from its start at normal speed with the original sound audible. The control is available when there are no editable caption rows or separate audible tracks. Captions already printed into the video are fine.
2. Open **AI auto-edit → Specs → Reviewed dialogue (SRT/VTT)**. In Italian, choose **Montaggio automatico AI → Specifiche → Dialogo verificato (SRT/VTT)**.
3. Choose the reviewed file and read the preview. The editor accepts up to 2 MB and 12,000 characters of text. Bad or out-of-range cues block the run until the file is replaced or cleared. Use **Cancel** to remove the reference and restore the previous caption setting.
4. Proceed only when you want the normal Auto-edit or estimate. Both can use credits. The selected words and the recording ID go to the edit planner as part of that request. The file itself, its filename and its cue times stay out of the reference. The existing Auto-edit workflow can still analyze the project media.

The words supply context for this edit. They never become measured speech, clip boundaries, project captions or instructions. The editor keeps its original timing evidence. Closing the form or changing projects clears the reference. Select it again for a new edit.

Run the offline tests with `py -3.11 -B scripts/test_local_dialogue.py`. They need neither the model nor an account.
