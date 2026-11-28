"""Translate reviewed Premiere placements to workspace clip clocks and stock identities."""
import argparse
import base64
import gzip
import hashlib
import json
import runpy
import zipfile
from collections import defaultdict
from pathlib import Path
from xml.etree import ElementTree as ET

native = runpy.run_path(str(Path(__file__).with_name("relink-premiere-timelines.py")))
TICKS = native["TICKS"]


def grade(effect, objects, binaries, archive, catalog):
    params = [objects[p.get("ObjectRef")] for p in effect.findall("Component/Params/Param")]
    result = {}
    controls = {"Temperature": ("temperature", 100), "Tint": ("tint", 100),
                "Exposure": ("exposure", 1), "Contrast": ("contrast", 100),
                "Highlights": ("highlights", 100), "Shadows": ("shadows", 100),
                "Whites": ("whites", 100), "Blacks": ("blacks", 100),
                "Saturation": ("saturation", 100)}
    for param in params:
        control = controls.get(param.findtext("Name"))
        if control and control[0] not in result:
            value = float(param.findtext("StartKeyframe").split(",")[1]) / control[1]
            result[control[0]] = round(value + (1 if control[0] == "contrast" else 0), 6)
    blob_id = params[0].find("StartKeyframeValue").get("BinaryHash")
    blob = base64.b64decode(binaries[blob_id]).rstrip(b"\0\r\n ")
    shader = ET.fromstring(blob)
    for lut in shader.findall(".//shader/parameters/LUT"):
        filename = (lut.text or "").strip('"')
        if filename:
            key = next(n for n in archive.namelist()
                       if "__MACOSX/" not in n and n.endswith("/" + Path(filename).name))
            sha = hashlib.sha256(archive.read(key)).hexdigest()
            asset = catalog["stock-" + sha[:24]]
            assert asset["media"]["sha256"] == sha
            result["colorLut"] = {"id": asset["id"], "name": asset["name"], "sha256": sha, "amount": 1}
    return result


def compile_sequences(args):
    review = json.loads(args.decisions.read_text(encoding="utf-8"))
    specs = json.loads(args.specs.read_text(encoding="utf-8"))
    extended = json.loads(args.extended.read_text(encoding="utf-8"))
    catalog = {}
    for f in args.catalog:
        catalog.update({x["id"]: x for x in json.loads(f.read_text(encoding="utf-8-sig"))["items"]})
    titles = ["Daylight car study", "Muted car study", "Monochrome car study",
              "High-contrast car study", "Mountain color study", "Mountain film gates", "Mountain film layers"]
    templates = []
    with zipfile.ZipFile(args.archive) as archive:
        for f in sorted(n for n in archive.namelist() if n.endswith(".prproj") and "__MACOSX/" not in n):
            root = ET.fromstring(gzip.decompress(archive.read(f)))
            objects = {e.get("ObjectID") or e.get("ObjectUID"): e for e in root}
            binaries = {e.get("BinaryHash"): e.text for e in root.iter("StartKeyframeValue") if e.text}
            placements = defaultdict(list)
            for row in native["active_placements"](root):
                placements[row["sequence"]].append(row)
            for seq in root.findall("Sequence"):
                rows = []
                source_group = next(objects[t.get("ObjectRef")] for t in seq.findall("TrackGroups/TrackGroup/Second")
                                    if objects[t.get("ObjectRef")].tag == "VideoTrackGroup")
                frame_rate = TICKS / int(source_group.findtext("TrackGroup/FrameRate"))
                assert frame_rate in (25, 50)
                canvas_width = int(source_group.findtext("FrameRect").split(",")[2])
                for row in placements[seq.findtext("Name")]:
                    name = row["original"]
                    decision = review[name]
                    asset = extended.get(name) or catalog[decision["catalogId"]]
                    duration = (row["endTicks"] - row["startTicks"]) / TICKS
                    ratio = min(1, asset["duration"] / specs[name]["seconds"])
                    start = row["inTicks"] / TICKS * ratio
                    end = min(asset["duration"], row["outTicks"] / TICKS * ratio)
                    speed = (end - start) / duration
                    assert .25 <= speed <= 4, (name, speed)
                    clip = {"catalogId": asset["id"], "lane": row["lane"], "start": row["startTicks"]/TICKS,
                            "duration": duration, "inPoint": start, "outPoint": end, "speed": speed,
                            "flipX": decision["horizontalFlip"], "blendMode": asset["blendMode"]}
                    item = objects[row["item"]]
                    chain = objects[item.find("ClipTrackItem/ComponentOwner/Components").get("ObjectRef")]
                    for ref in chain.findall("ComponentChain/Components/Component"):
                        effect = objects[ref.get("ObjectRef")]
                        match = effect.findtext(".//MatchName")
                        if match == "AE.ADBE Lumetri":
                            clip["grade"] = grade(effect, objects, binaries, archive, catalog)
                        else:
                            params = [objects[t.get("ObjectRef")] for t in effect.findall(".//Param")]
                            if match == "AE.ADBE Motion":
                                scale = next(p for p in params if p.findtext("Name") == "Scale")
                                clip["scale"] = float(scale.findtext("StartKeyframe").split(",")[1])/100 * specs[name]["size"][0]/canvas_width
                            elif match == "AE.ADBE Opacity":
                                mode = next(p for p in params if p.findtext("ParameterID") == "3")
                                clip["blendMode"] = {"4": "multiply", "10": "screen"}[mode.findtext("StartKeyframe").split(",")[1]]
                            else:
                                raise ValueError("Unsupported effect " + str(match))
                    rows.append(clip)
                title = titles[len(templates)]
                if title == "Mountain film gates":
                    # The source leaves only a transparent film border for 65 frames.
                    # Retain the mountain take's full source range and the next cut.
                    first, following = sorted(
                        (clip for clip in rows if clip["lane"] == 1),
                        key=lambda clip: clip["start"],
                    )[:2]
                    assert (first["start"], first["duration"], following["start"]) == (0, 24.24, 26.84)
                    first["duration"] = following["start"] - first["start"]
                    first["speed"] = (first["outPoint"] - first["inPoint"]) / first["duration"]
                templates.append({"id": "-".join(title.lower().split()), "name": title,
                                  "frameRate": int(frame_rate), "clips": rows})
    assert len(templates) == 7 and sum(len(t["clips"]) for t in templates) == 90
    args.output.write_text(json.dumps(templates, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    for key in ("archive", "decisions", "specs", "extended", "output"):
        parser.add_argument("--" + key, type=Path, required=True)
    parser.add_argument("--catalog", type=Path, nargs="+", required=True)
    compile_sequences(parser.parse_args())
