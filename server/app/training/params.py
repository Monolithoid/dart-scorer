"""What the administrator can tune about the training."""

from pydantic import BaseModel, Field


class Params(BaseModel):
    """Settings of the CNN and of its training. The defaults suit a few hundred volleys."""

    # Side in pixels of the square image the network sees (a multiple of 32).
    input_size: int = Field(384, ge=160, le=640, multiple_of=32)
    # Passes over the training samples: from scratch, and to reinforce a model.
    epochs: int = Field(60, ge=1, le=500)
    reinforce_epochs: int = Field(20, ge=1, le=500)
    # Epochs at the start with the pretrained part frozen: the new layers settle first.
    freeze_epochs: int = Field(5, ge=0, le=100)
    batch_size: int = Field(16, ge=1, le=128)
    learning_rate: float = Field(1e-3, gt=0, le=0.1)
    # The pretrained part learns more slowly: its learning rate times this.
    backbone_factor: float = Field(0.2, gt=0, le=1)
    weight_decay: float = Field(1e-4, ge=0, le=0.1)
    # Width in heat map cells of the spot drawn at each tip.
    sigma: float = Field(1.5, ge=0.5, le=5)
    # Augmentation: mirror, shift in view pixels, brightness and contrast change.
    flip: bool = True
    shift: int = Field(16, ge=0, le=100)
    color: float = Field(0.25, ge=0, le=0.8)
    # A tip is found when the peak is above this, and right within this distance.
    threshold: float = Field(0.3, gt=0, lt=1)
    tolerance_mm: float = Field(6, gt=0, le=50)
    # Processor threads the training uses; the rest stays for the site.
    threads: int = Field(4, ge=1, le=64)
    seed: int = 1


class Settings(BaseModel):
    """What the training does by itself."""

    params: Params = Params()
    # Reinforce when this many new volleys came since the last run; 0 turns it off.
    every: int = Field(10, ge=0, le=100_000)
