"""Ship Streng's and the shared DSP library's notices with the browser DSP."""
from pathlib import Path
import re
import sys

own, shared, destination = map(Path, sys.argv[1:])
text = own.read_text().strip()
# Preserve the upstream wording while treating paths to the private research
# tree as text. Public performance credits live alongside the recordings.
text = text.replace("[Docs/audio](Docs/audio)", "`Docs/audio`")
text = re.sub(r"\[([^\]]+)\]\((Docs/[^)]*)\)", r"\1 (`\2`)", text)
text += "\n\n[Sources and checksums for the playing room](../recordings/credits.json)"
shared_text = shared.read_text().split("\n", 2)[2].strip()
text += "\n\n## Protocodus DSP\n\n[Shared DSP license](./PROTOCODUS-DSP-LICENSE.txt)\n\n" + shared_text
text += "\n\n## Browser runtime\n\nThe browser builds include routines from LLVM, WASI libc and musl. [Runtime licenses](../../oregana/dsp/RUNTIME-LICENSES.txt)\n"
destination.write_text(text.rstrip() + "\n")
