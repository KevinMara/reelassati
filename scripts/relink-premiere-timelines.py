"""Conform visually reviewed catalog media and relink a copy of each Premiere timeline."""
import argparse
import base64
import csv
import gzip
import hashlib
import json
import subprocess
import zipfile
from fractions import Fraction
from pathlib import Path
from xml.etree import ElementTree as ET


TICKS = 254016000000


def probe(path):
    raw = subprocess.check_output([
        "ffprobe", "-v", "error", "-select_streams", "v:0", "-show_streams",
        "-of", "json", str(path),
    ])
    return json.loads(raw)["streams"][0]


def conform(path, destination, spec, mirror, alpha):
    fps = Fraction(spec["fps"]).limit_denominator(1001)
    frames = round(spec["seconds"] * fps)
    width, height = spec["size"]

    def verify(file):
        stream = probe(file)
        assert (stream["width"], stream["height"]) == (width, height)
        assert int(stream["nb_frames"]) == frames
        assert Fraction(stream["avg_frame_rate"]) == fps
        if alpha:
            assert stream["pix_fmt"].startswith("yuva")

    if destination.exists():
        verify(destination)
        return
    source = probe(path)
    source_duration = float(source.get("duration") or subprocess.check_output([
        "ffprobe", "-v", "error", "-show_entries", "format=duration",
        "-of", "default=nw=1:nk=1", str(path),
    ]))
    input_args = ["-c:v", "libvpx-vp9"] if alpha else []
    # Keep natural motion for trims. Stretch short sources once across the full
    # take so that a loop boundary cannot jump in the middle of a dolly or a flare.
    stretch = max(1., spec["seconds"] / source_duration)
    filters = [f"setpts=(PTS-STARTPTS)*{stretch:.12f}", f"fps={fps}",
               f"scale={width}:{height}:force_original_aspect_ratio=increase",
               f"crop={width}:{height}", "setsar=1"]
    if mirror:
        filters.append("hflip")
    filters.append("tpad=stop_mode=clone:stop_duration=1")
    codec = (["-c:v", "prores_ks", "-profile:v", "4", "-qscale:v", "30",
              "-alpha_bits", "8", "-pix_fmt", "yuva444p10le"] if alpha else
             ["-c:v", "libx264", "-preset", "veryfast", "-crf", "19",
              "-pix_fmt", "yuv420p", "-movflags", "+faststart"])
    tmp = destination.with_name(destination.stem + ".working" + destination.suffix)
    subprocess.run(["ffmpeg", "-nostdin", "-y", "-v", "error", "-threads", "4",
                    *input_args, "-i", str(path), "-an", "-vf", ",".join(filters),
                    "-frames:v", str(frames), *codec, "-threads", "4", str(tmp)],
                   check=True)
    verify(tmp)
    tmp.replace(destination)


def active_placements(root):
    objects = {e.get("ObjectID") or e.get("ObjectUID"): e for e in root}
    for sequence in root.findall("Sequence"):
        for ref in sequence.findall("TrackGroups/TrackGroup/Second"):
            group = objects[ref.get("ObjectRef")]
            if group.tag != "VideoTrackGroup":
                continue
            for track_ref in group.findall("TrackGroup/Tracks/Track"):
                track = objects[track_ref.get("ObjectURef")]
                for item_ref in track.findall("ClipTrack/ClipItems/TrackItems/TrackItem"):
                    item = objects[item_ref.get("ObjectRef")]
                    sub = objects[item.find("ClipTrackItem/SubClip").get("ObjectRef")]
                    clip = objects[sub.find("Clip").get("ObjectRef")].find("Clip")
                    source = objects[clip.find("Source").get("ObjectRef")]
                    media = objects[source.find("MediaSource/Media").get("ObjectURef")]
                    span = item.find("ClipTrackItem/TrackItem")
                    yield {
                        "sequence": sequence.findtext("Name"), "lane": int(track_ref.get("Index")) + 1,
                        "item": item.get("ObjectID"), "startTicks": int(span.findtext("Start")),
                        "endTicks": int(span.findtext("End")), "inTicks": int(clip.findtext("InPoint", "0")),
                        "outTicks": int(clip.findtext("OutPoint")), "original": media.findtext("Title"),
                        "mediaUID": media.get("ObjectUID"),
                    }


def relink_luts(root, archive, directory):
    """Lumetri stores its CUBE filename in an XML document inside a binary parameter."""
    members = {Path(n).name: n for n in archive.namelist()
               if n.endswith(".cube") and "__MACOSX/" not in n}
    result = []
    hashes = {}
    for field in root.iter("StartKeyframeValue"):
        if field.get("Encoding") != "base64":
            continue
        data = base64.b64decode(field.text or "")
        if not data.startswith(b"<Lumetri>"):
            continue
        xml = ET.fromstring(data.rstrip(b"\x00\r\n "))
        for tag in xml.findall(".//shader/parameters/LUT"):
            old = (tag.text or "").strip('"')
            if not old:
                continue
            member = members[Path(old).name]
            lut = directory / "Looks" / Path(member).name
            lut.parent.mkdir(exist_ok=True)
            payload = archive.read(member)
            lut.write_bytes(payload)
            # Change only the path bytes. Preserve every other shader field,
            # floating-point literal and the original binary terminator.
            before = ET.tostring(tag, encoding="utf-8").strip()
            tag.text = '"' + str(lut) + '"'
            after = ET.tostring(tag, encoding="utf-8").strip()
            if data.count(before) != 1:
                raise ValueError("Ambiguous Lumetri LUT reference")
            data = data.replace(before, after, 1)
            field.text = base64.b64encode(data).decode("ascii")
            # Adobe combines a unique binary identity with the payload byte count.
            digest = hashlib.sha256(data).hexdigest()
            hashes[field.get("BinaryHash")] = f"{digest[:8]}-{digest[8:12]}-{digest[12:16]}-{digest[16:20]}-{digest[20:24]}{len(data):08x}"
            result.append((member, hashlib.sha256(payload).hexdigest()))
    for field in root.iter():
        previous = field.get("BinaryHash")
        if previous in hashes:
            field.set("BinaryHash", hashes[previous])
    return result


def relink(args):
    decisions = json.loads(args.decisions.read_text(encoding="utf-8"))
    candidates = {row["id"]: row for row in json.loads(args.candidates.read_text(encoding="utf-8"))}
    specs = json.loads(args.specs.read_text(encoding="utf-8"))
    directory = args.out.resolve()
    media_dir = directory / "Media"
    media_dir.mkdir(parents=True, exist_ok=True)
    paths = {}
    for name, decision in decisions.items():
        candidate = candidates[decision["catalogId"]]
        path = Path(candidate["local"])
        with path.open("rb") as stream:
            assert hashlib.file_digest(stream, "sha256").hexdigest() == decision["mediaSha256"]
        alpha = name.lower().endswith(".mov")
        if alpha and candidate["media"]["contentType"] != "video/webm":
            raise ValueError("A transparent source needs a reviewed alpha replacement: " + name)
        destination = media_dir / name
        conform(path, destination, specs[name], decision["horizontalFlip"], alpha)
        paths[name] = destination
        print("Conformed", name, flush=True)

    log = []
    looks = []
    with zipfile.ZipFile(args.archive) as archive:
        for member in archive.namelist():
            if not member.endswith(".prproj") or "__MACOSX/" in member:
                continue
            original = archive.read(member)
            root = ET.fromstring(gzip.decompress(original))
            placements = list(active_placements(root))
            for lut, sha in relink_luts(root, archive, directory):
                looks.append({"project": Path(member).name, "sourceLut": lut, "sha256": sha})
            for row in placements:
                name = row["original"]
                decision = decisions[name]
                log.append({"project": Path(member).name, "projectSha256": hashlib.sha256(original).hexdigest(),
                            **row, **decision, "conformedFile": paths[name].relative_to(directory).as_posix()})
            # Update both copies of RelativePath. Premiere keeps two per Media object.
            for media in root.findall("Media"):
                name = media.findtext("Title")
                if name not in paths:
                    continue
                if media.find("RelativePath") is None:
                    ET.SubElement(media, "RelativePath")
                for child in media:
                    if child.tag == "RelativePath":
                        child.text = paths[name].relative_to(directory).as_posix()
                    elif child.tag in {"FilePath", "ActualMediaFilePath"}:
                        child.text = str(paths[name])
                for tag in ("ModificationState", "ContentAndMetadataState"):
                    for state in media.findall(tag):
                        media.remove(state)
            target = directory / Path(member).name
            target.write_bytes(gzip.compress(ET.tostring(root, encoding="utf-8", xml_declaration=True), mtime=0))
            reopened = ET.fromstring(gzip.decompress(target.read_bytes()))
            assert list(active_placements(reopened)) == placements
            for media in reopened.findall("Media"):
                if media.get("ObjectUID") in {r["mediaUID"] for r in placements}:
                    assert (directory / media.findtext("RelativePath")).is_file()
                    assert Path(media.findtext("ActualMediaFilePath")).is_file()
    with (directory / "swaps.csv").open("w", encoding="utf-8-sig", newline="") as stream:
        writer = csv.DictWriter(stream, fieldnames=list(log[0]))
        writer.writeheader()
        writer.writerows(log)
    (directory / "looks.json").write_text(json.dumps(looks, indent=2), encoding="utf-8")
    print(f"{len({r['project'] for r in log})} projects, {len(log)} placements", flush=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    for name in ("archive", "decisions", "candidates", "specs", "out"):
        parser.add_argument("--" + name, type=Path, required=True)
    relink(parser.parse_args())
