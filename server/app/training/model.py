"""The network: a small pretrained backbone and a head that draws a heat map.

The input is the rectified view of the board. The output is a heat map at a quarter
of the resolution, where each tip is a spot, and the shift of the tip inside its
cell. The score is not the network's business: it is found from the tip, by geometry.
"""

import math

import torch
from torch import nn
from torch.nn import functional as F
from torchvision.models import MobileNet_V3_Small_Weights, mobilenet_v3_small

STRIDE = 4
MEAN = (0.485, 0.456, 0.406)
STD = (0.229, 0.224, 0.225)


class TipNet(nn.Module):
    def __init__(self, pretrained: bool = True) -> None:
        super().__init__()
        weights = MobileNet_V3_Small_Weights.IMAGENET1K_V1 if pretrained else None
        self.backbone = mobilenet_v3_small(weights=weights).features
        # The last block of each resolution, from the finest to the coarsest.
        self.taps = self._taps()
        channels = self._channels()
        self.lateral = nn.ModuleList(nn.Conv2d(c, 64, 1) for c in channels)
        self.head = nn.Sequential(
            nn.Conv2d(64, 64, 3, padding=1), nn.ReLU(inplace=True), nn.Conv2d(64, 3, 1)
        )
        # Start with few spots: the usual remedy to the weight of the empty cells.
        with torch.no_grad():
            self.head[-1].bias[0] = -4.0

    def _outputs(self, x: torch.Tensor) -> list[torch.Tensor]:
        found = []
        for block in self.backbone:
            x = block(x)
            found.append(x)
        return found

    def _taps(self) -> list[int]:
        with torch.no_grad():
            sizes = [o.shape[-1] for o in self._outputs(torch.zeros(1, 3, 128, 128))]
        taps = [i for i in range(len(sizes) - 1) if sizes[i] != sizes[i + 1]] + [len(sizes) - 1]
        # Keep from the stride 4 to the coarsest.
        return [i for i in taps if sizes[i] <= 128 // STRIDE]

    def _channels(self) -> list[int]:
        with torch.no_grad():
            outputs = self._outputs(torch.zeros(1, 3, 128, 128))
        return [outputs[i].shape[1] for i in self.taps]

    def forward(self, x: torch.Tensor) -> tuple[torch.Tensor, torch.Tensor]:
        """Heat map logits (N, 1, H, W) and offsets in cells (N, 2, H, W)."""
        outputs = self._outputs(x)
        maps = [lateral(outputs[i]) for lateral, i in zip(self.lateral, self.taps, strict=True)]
        merged = maps[-1]
        for finer in reversed(maps[:-1]):
            merged = finer + F.interpolate(merged, size=finer.shape[-2:], mode="nearest")
        out = self.head(merged)
        return out[:, :1], out[:, 1:]

    def backbone_parameters(self):
        return self.backbone.parameters()

    def new_parameters(self):
        return [*self.lateral.parameters(), *self.head.parameters()]


class Exported(nn.Module):
    """What the browser runs: the heat map as probabilities, and the offsets."""

    def __init__(self, net: TipNet) -> None:
        super().__init__()
        self.net = net

    def forward(self, x: torch.Tensor) -> tuple[torch.Tensor, torch.Tensor]:
        heat, offset = self.net(x)
        return torch.sigmoid(heat), offset


def targets(
    tips: list[list[tuple[float, float]]], size: int, span: float, sigma: float
) -> tuple[torch.Tensor, torch.Tensor, torch.Tensor]:
    """Heat map, offsets and offsets mask for the tips (view millimetres) of a batch."""
    cells = size // STRIDE
    heat = torch.zeros(len(tips), 1, cells, cells)
    offset = torch.zeros(len(tips), 2, cells, cells)
    mask = torch.zeros(len(tips), 1, cells, cells)
    axis = torch.arange(cells, dtype=torch.float32)
    for n, group in enumerate(tips):
        for x, y in group:
            # Millimetres to cells: the view spans `span` mm over `cells` cells.
            cx, cy = (x / span + 0.5) * cells - 0.5, (y / span + 0.5) * cells - 0.5
            if not (-0.5 <= cx < cells - 0.5 and -0.5 <= cy < cells - 0.5):
                continue
            gx = torch.exp(-((axis - cx) ** 2) / (2 * sigma**2))
            gy = torch.exp(-((axis - cy) ** 2) / (2 * sigma**2))
            heat[n, 0] = torch.maximum(heat[n, 0], gy[:, None] * gx[None, :])
            ix, iy = min(max(round(cx), 0), cells - 1), min(max(round(cy), 0), cells - 1)
            heat[n, 0, iy, ix] = 1.0
            offset[n, :, iy, ix] = torch.tensor([cx - ix, cy - iy])
            mask[n, 0, iy, ix] = 1.0
    return heat, offset, mask


def loss_function(
    heat: torch.Tensor, offset: torch.Tensor, target: tuple[torch.Tensor, ...]
) -> torch.Tensor:
    """The focal loss of CenterNet on the heat map, plus the L1 of the offsets."""
    goal, goal_offset, mask = target
    p = torch.sigmoid(heat).clamp(1e-4, 1 - 1e-4)
    positive = goal.eq(1).float()
    negative = 1 - positive
    positives = (torch.log(p) * (1 - p) ** 2 * positive).sum()
    negatives = (torch.log(1 - p) * p**2 * (1 - goal) ** 4 * negative).sum()
    count = positive.sum().clamp(min=1)
    focal = -(positives + negatives) / count
    shift = (F.l1_loss(offset, goal_offset, reduction="none") * mask).sum() / count
    return focal + shift


def decode(
    heat: torch.Tensor, offset: torch.Tensor, span: float, threshold: float, limit: int = 3
) -> list[list[tuple[float, float, float]]]:
    """Per image, up to `limit` tips (x mm, y mm, confidence) from probabilities."""
    n, _, h, w = heat.shape
    peaks = heat * (F.max_pool2d(heat, 3, 1, 1) == heat).float()
    found: list[list[tuple[float, float, float]]] = []
    for i in range(n):
        values, indexes = peaks[i, 0].flatten().topk(min(limit, h * w))
        group = []
        for value, index in zip(values.tolist(), indexes.tolist(), strict=True):
            if value < threshold:
                break
            iy, ix = divmod(index, w)
            cx = ix + float(offset[i, 0, iy, ix])
            cy = iy + float(offset[i, 1, iy, ix])
            group.append(((cx + 0.5) / w * span - span / 2, (cy + 0.5) / h * span - span / 2, value))
        found.append(group)
    return found


def distance(a: tuple[float, float], b: tuple[float, float]) -> float:
    return math.hypot(a[0] - b[0], a[1] - b[1])
