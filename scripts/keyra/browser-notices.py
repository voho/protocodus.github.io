"""Ship the upstream acoustic notices and reference credits for the browser DSP."""
from pathlib import Path
import sys

original, destination, shared = map(Path, sys.argv[1:])
# The native plug-in, graphics, and commercial DAW SDKs are separate builds.
text = original.read_text()
for heading in ("## JUCE ", "## Reason Rack Extension"):
    text = text.split(heading, 1)[0]
text = text.strip()
text = text.replace("Experiments/Research/GrandPianoV2/reference/ATTRIBUTION.md)", "./SALAMANDER-ATTRIBUTION.md)")
text = text.replace("Experiments/Research/GrandPianoV2/reference/upstream/LICENSE-CC-BY-3.0.txt)", "./SALAMANDER-CC-BY-3.0.txt)")
text = text.replace("(External/ProtocodusDSP/LICENSE)", "(./PROTOCODUS-DSP-LICENSE.txt)")
text = text.replace("(External/ProtocodusDSP/THIRD_PARTY_NOTICES.md)", "(#protocodus-dsp-notices)")
shared_text = shared.read_text().split("\n", 2)[2].strip()
text += "\n\n## Protocodus DSP notices\n\n" + shared_text
text += "\n\n## Browser runtime\n\nThe browser builds include routines from LLVM, WASI libc and musl. Binaryen generates the JavaScript build. [Runtime licenses](../../oregana/dsp/RUNTIME-LICENSES.txt)\n"
destination.write_text(text)
