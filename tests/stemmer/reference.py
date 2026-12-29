"""Writes reference.json from Stem Fission's own code. Needs torch, torchaudio and a clone of
https://github.com/facebookresearch/stem-fission. Usage: python3 tests/stemmer/reference.py CLONE
"""
import json, sys
from pathlib import Path
import torch
from torchaudio.functional import resample
sys.path.insert(0, sys.argv[1])
from stem_fission.encoder import log_mel_spectrogram

i = torch.arange(8 * 44100, dtype=torch.float64)
sweep = torch.stack([.4 * torch.sin(3e-6 * i * i), .3 * torch.sin(.02 * i) + .1 * torch.sin(2e-6 * i * i)]).float().double()  # what the page works from, transformed without rounding
mel = log_mel_spectrogram(resample(sweep.float().mean(0, keepdim=True), 44100, 24000))
if mel.shape[-1] != 128: mel = mel.transpose(-1, -2)
window = torch.hann_window(2048, dtype=torch.float64)
spectrum = torch.stft(sweep, 2048, 441, window=window, return_complex=True).transpose(1, 2)
masks = torch.tensor([.05 * (row + 1) * (1 if row % 3 else -1) for row in range(16)]).view(2, 4, 2, 1, 1)
stems = (torch.complex(masks[0], masks[1]) * spectrum).flatten(0, 1).transpose(1, 2)
stems = torch.istft(stems, 2048, 441, window=window, length=sweep.shape[-1])[:, ::7]

def places(x, n=40):
    x = x.flatten()
    return [float(f'{float(x[int((k + .5) * len(x) / n)]):.7g}') for k in range(n)]

planes = torch.view_as_real(spectrum).movedim(-1, 1)
Path(__file__).with_name('reference.json').write_text(json.dumps(
    {'mel': places(mel), 'spectrum': places(planes), 'stems': places(stems)}, indent=1) + '\n')
