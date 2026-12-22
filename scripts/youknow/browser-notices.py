"""Ship YouKnow's and the shared DSP library's notices with the browser DSP."""
from pathlib import Path
import sys

own, shared, destination = map(Path, sys.argv[1:])
text = own.read_text().strip()
shared_text = shared.read_text().split("\n", 2)[2].strip()
text += "\n\n## Protocodus DSP\n\n[Shared DSP license](./PROTOCODUS-DSP-LICENSE.txt)\n\n" + shared_text
text += "\n\n## Browser runtime\n\nThe browser builds include routines from LLVM, WASI libc and musl. [Runtime licenses](../../oregana/dsp/RUNTIME-LICENSES.txt)\n"
destination.write_text(text + "\n")
