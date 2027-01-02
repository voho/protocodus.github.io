#!/usr/bin/env python3
"""Import original Streng artwork and panel geometry only."""
import json
from pathlib import Path
import re
import shutil
import sys


web = Path(__file__).resolve().parents[2] / "fun/streng"
src = Path(sys.argv[1])


def read_data(path):
    # Parse the JSON assignment without running any code from the review folder.
    return json.JSONDecoder().raw_decode(path.read_text().split("=", 1)[1].strip())[0]


def write_data(key, data, path):
    raw = json.dumps(data, ensure_ascii=False, separators=(",", ":"), allow_nan=False)
    (web / path).write_text(f"window.{key}={raw};\n")


def require(condition, reason):
    if not condition:
        raise ValueError(reason)


(web / "art").mkdir(exist_ok=True)
panel = read_data(src / "Rack.js")
hardware = {"TapeHorz", "CVJack", "AudioJack", "PatchBrowseGroup", "Placeholder", "TrimKnob",
            "Routing_Icon_White_02_1frames"}
original_art = set("""
    Again Amounts Bend BowGrip BowMode Change ChangeHand Contact Cue Dial36 Dial46 Dial48 Dial53
    Dial58 Dial60 Fader Hand Instrument0 Instrument1 Instrument2 Keys Lamp Mod ModChange ModChangeHand
    Page Portrait Reason_GUI_back_root_Panel Reason_GUI_folded_back_root_Panel
    Reason_GUI_folded_front_root_Panel Reason_GUI_front_root_Panel Section Signed36 Signed46 Signed48
    Stroke0 Stroke1 Stroke2 Stroke3 Stroke4 Stroke5 Stroke6 Tab0 Tab1 Tab2 Tab3 Texture Wood Preferred Strings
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
