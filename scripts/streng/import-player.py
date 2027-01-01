#!/usr/bin/env python3
"""Import the reviewed playing room's original panel art and credited comparisons.

Run after build-dsp.sh. The local review folder is an input, never a deployment
directory. The browser builds its own DSP and draws its own host hardware.
"""
import base64
import hashlib
import io
import json
from pathlib import Path
import re
import shutil
import sys
import wave
import zipfile


web = Path(__file__).resolve().parents[2] / "fun/streng"
src = Path(sys.argv[1]) / "Play"


def read_data(path):
    # Parse the JSON assignment without running any code from the review folder.
    return json.JSONDecoder().raw_decode(path.read_text().split("=", 1)[1].strip())[0]


def write_data(key, data, path):
    raw = json.dumps(data, ensure_ascii=False, separators=(",", ":"), allow_nan=False)
    (web / path).write_text(f"window.{key}={raw};\n")


def digest(raw):
    return hashlib.sha256(raw).hexdigest()


def add_file(archive, path, data):
    entry = zipfile.ZipInfo(path, (2027, 1, 1, 0, 0, 0))
    entry.compress_type = zipfile.ZIP_DEFLATED
    entry.external_attr = 0o644 << 16
    archive.writestr(entry, data)


def require(condition, reason):
    if not condition:
        raise ValueError(reason)


data = read_data(src / "Data.js")
bank = read_data(web / "metadata.js")
require(data["binary"] == digest((web / "dsp/streng-scalar.wasm").read_bytes()), "Engine mismatch")
for field in ("keys", "scales"):
    require(data[field] == bank[field], "Mismatched " + field)
for a, b in zip(bank["patches"], data["patches"], strict=True):
    require(a["name"] == b["name"], "Different factory bank")
    require(all(abs(x - y) < 1e-7 for x, y in zip(a["values"], b["values"], strict=True)), a["name"])

for folder in ("art", "recordings", "performances"):
    (web / folder).mkdir(exist_ok=True)

panel = read_data(src / "Rack.js")
hardware = {"TapeHorz", "CVJack", "AudioJack", "PatchBrowseGroup", "Placeholder", "TrimKnob",
            "Routing_Icon_White_02_1frames"}
original_art = set("""
    Again Amounts Bend BowGrip BowMode Change ChangeHand Contact Cue Dial36 Dial46 Dial48 Dial53
    Dial58 Dial60 Fader Hand Instrument0 Instrument1 Instrument2 Keys Lamp Mod ModChange ModChangeHand
    Page Portrait Reason_GUI_back_root_Panel Reason_GUI_folded_back_root_Panel
    Reason_GUI_folded_front_root_Panel Reason_GUI_front_root_Panel Section Signed36 Signed46 Signed48
    Stroke0 Stroke1 Stroke2 Stroke3 Stroke4 Stroke5 Stroke6 Tab0 Tab1 Tab2 Tab3 Texture Wood
""".split())
for key in hardware:
    panel["textures"].pop(key, None)
require(panel["textures"].keys() == original_art, "Review newly added or removed panel artwork")
for key, texture in panel["textures"].items():
    for path in texture["paths"]:
        require(re.fullmatch(re.escape(key) + r"(-[0-9]+)?\.webp", path), path)
        shutil.copyfile(src / "Art" / path, web / "art" / path)
for widgets in panel["view"].values():
    for widget in widgets:
        if widget["asset"] in hardware:
            widget["asset"] = ""
        require(len(widget["mask"]) == 56, "Changed panel visibility states")
write_data("StrengArt", panel, "panel.js")

recordings = {}
with zipfile.ZipFile(web / "performances/all.zip", "w") as collection:
    for take in data["clips"]:
        name = take["slug"]
        key = take.get("ref", name)
        for slug in (name, key):
            require(re.fullmatch(r"[a-zA-Z0-9-]+", slug), slug)
        links = take["links"]
        require(links and all(url.startswith("https://") for _, url in links), name)
        if key not in recordings:
            raw = base64.b64decode(read_data(src / "Audio" / (key + ".js")))
            with wave.open(io.BytesIO(raw), "rb") as wav:
                require(wav.getframerate() == 48000 and wav.getnchannels() == 2, key)
                require(wav.getnframes() == take["frames"], key)
            (web / "recordings" / (key + ".wav")).write_bytes(raw)
            recordings[key] = dict(sha256=digest(raw), frames=take["frames"], credit=take["credit"], links=links)
            if "source_sha256" in take:
                # The teaching examples use a 16-bit listening copy of the master.
                recordings[key]["source_sha256"] = take["source_sha256"]
        take.pop("source_sha256", None)
        require(recordings[key]["frames"] == take["frames"], name)
        require(recordings[key]["sha256"] == take["reference_sha256"], key)
        sources = [take["credit"], "", *(f"{label}  {url}" for label, url in links)]
        sources.extend(["", "Reconstructed notes and controls for Streng. The recording is available separately."])
        with zipfile.ZipFile(web / "performances" / (name + ".zip"), "w") as bundle:
            for path in take.pop("downloads") + ["Sources.txt"]:
                require(Path(path).name == path, path)
                if path == "Sources.txt":
                    raw = ("\n".join(sources) + "\n").encode()
                else:
                    require(Path(path).suffix in {".mid", ".csv", ".md", ".json", ".repatch"}, path)
                    raw = (src / "Takes" / name / path).read_bytes()
                require(b"/Users/" not in raw and b"file:///" not in raw, path)
                add_file(bundle, path, raw)
                add_file(collection, name + "/" + path, raw)
        for field in ("reference_sha256", "stems", "filesUsed", "brief"):
            take.pop(field, None)
write_data("StrengPerformances", data["clips"], "performances.js")
(web / "recordings/credits.json").write_text(json.dumps(recordings, ensure_ascii=False, indent=2) + "\n")
print(len(data["clips"]), "performances and", len(recordings), "credited recordings")
