"""Training, evaluation and export of the model. Runs in its own process."""

import json
import random
import sys
import time
import traceback
from collections.abc import Callable
from pathlib import Path

import numpy as np
import torch
from PIL import Image

from app.training import registry
from app.training.model import (
    MEAN,
    STD,
    Exported,
    TipNet,
    decode,
    distance,
    loss_function,
    targets,
)
from app.training.params import Params
from app.training.samples import Sample, all_samples, split


def load_image(sample: Sample, size: int) -> torch.Tensor:
    """The view as a uint8 tensor (3, size, size)."""
    with Image.open(sample.image) as image:
        image = image.convert("RGB").resize((size, size), Image.Resampling.BILINEAR)
    return torch.from_numpy(np.asarray(image).copy()).permute(2, 0, 1)


def normalise(batch: torch.Tensor) -> torch.Tensor:
    mean = torch.tensor(MEAN).view(1, 3, 1, 1)
    std = torch.tensor(STD).view(1, 3, 1, 1)
    return (batch.float() / 255 - mean) / std


def augment(
    image: torch.Tensor, tips: list[tuple[float, float]], span: float, params: Params, rng: random.Random
) -> tuple[torch.Tensor, list[tuple[float, float]]]:
    """A changed copy of a view and of its tips in millimetres."""
    size = image.shape[-1]
    tips = list(tips)
    if params.flip and rng.random() < 0.5:
        image = image.flip(-1)
        tips = [(-x, y) for x, y in tips]
    if params.shift:
        dx, dy = rng.randint(-params.shift, params.shift), rng.randint(-params.shift, params.shift)
        # The shift is in pixels of the network input.
        moved = torch.zeros_like(image)
        sx, sy = slice(max(dx, 0), size + min(dx, 0)), slice(max(dy, 0), size + min(dy, 0))
        tx, ty = slice(max(-dx, 0), size + min(-dx, 0)), slice(max(-dy, 0), size + min(-dy, 0))
        moved[:, sy, sx] = image[:, ty, tx]
        image = moved
        mm = span / size
        tips = [(x + dx * mm, y + dy * mm) for x, y in tips]
    if params.color:
        gain = 1 + rng.uniform(-params.color, params.color)
        bias = rng.uniform(-params.color, params.color) * 60
        image = (image.float() * gain + bias).clamp(0, 255).to(torch.uint8)
    return image, tips


def evaluate(
    net: TipNet, samples: list[Sample], images: list[torch.Tensor], params: Params
) -> dict[str, float]:
    """How well the tips are found: right within the tolerance, and the error."""
    net.eval()
    hits = found = expected = 0
    errors: list[float] = []
    with torch.no_grad():
        for start in range(0, len(samples), 32):
            chunk = samples[start : start + 32]
            batch = normalise(torch.stack(images[start : start + 32]))
            heat, offset = net(batch)
            for sample, group in zip(
                chunk, decode(torch.sigmoid(heat), offset, chunk[0].span, params.threshold), strict=True
            ):
                left = list(sample.tips)
                expected += len(left)
                found += len(group)
                for x, y, _ in group:
                    if not left:
                        break
                    best = min(left, key=lambda tip: distance(tip, (x, y)))
                    gap = distance(best, (x, y))
                    if gap <= params.tolerance_mm:
                        hits += 1
                        errors.append(gap)
                        left.remove(best)
    precision = hits / found if found else 0.0
    recall = hits / expected if expected else 0.0
    f1 = 2 * precision * recall / (precision + recall) if hits else 0.0
    return {
        "f1": round(f1, 4),
        "precision": round(precision, 4),
        "recall": round(recall, 4),
        "error_mm": round(float(np.mean(errors)), 3) if errors else None,
        "samples": len(samples),
    }


def train(
    train_samples: list[Sample],
    test_samples: list[Sample],
    params: Params,
    state: dict | None,
    reinforce: bool,
    progress: Callable[[dict], None],
    stopped: Callable[[], bool] = lambda: False,
) -> tuple[TipNet, dict]:
    """Trains from the pretrained weights, or from `state` to reinforce a model."""
    torch.set_num_threads(params.threads)
    torch.manual_seed(params.seed)
    rng = random.Random(params.seed)
    net = TipNet(pretrained=state is None)
    if state is not None:
        net.load_state_dict(state)
    size = params.input_size
    images = [load_image(s, size) for s in train_samples]
    test_images = [load_image(s, size) for s in test_samples]
    epochs = params.reinforce_epochs if reinforce else params.epochs
    freeze = 0 if reinforce else params.freeze_epochs
    optimiser = torch.optim.AdamW(
        [
            {"params": net.backbone_parameters(), "lr": params.learning_rate * params.backbone_factor},
            {"params": net.new_parameters(), "lr": params.learning_rate},
        ],
        weight_decay=params.weight_decay,
    )
    schedule = torch.optim.lr_scheduler.CosineAnnealingLR(optimiser, max(epochs, 1))
    history: list[dict] = []
    started = time.time()
    for epoch in range(1, epochs + 1):
        if stopped():
            raise registry.Stopped
        net.train()
        for p in net.backbone_parameters():
            p.requires_grad = epoch > freeze
        order = list(range(len(train_samples)))
        rng.shuffle(order)
        total = 0.0
        for start in range(0, len(order), params.batch_size):
            picked = order[start : start + params.batch_size]
            views, tips = [], []
            for i in picked:
                view, group = augment(images[i], list(train_samples[i].tips), train_samples[i].span, params, rng)
                views.append(view)
                tips.append(group)
            span = train_samples[picked[0]].span
            if any(train_samples[i].span != span for i in picked):
                raise RuntimeError("The views do not all span the same width.")
            goal = targets(tips, size, span, params.sigma)
            heat, offset = net(normalise(torch.stack(views)))
            loss = loss_function(heat, offset, goal)
            optimiser.zero_grad()
            loss.backward()
            optimiser.step()
            total += loss.item() * len(picked)
        schedule.step()
        entry: dict = {"epoch": epoch, "loss": round(total / max(len(order), 1), 4)}
        if test_samples and (epoch % 5 == 0 or epoch == epochs):
            entry["test"] = evaluate(net, test_samples, test_images, params)
        history.append(entry)
        progress({"epoch": epoch, "epochs": epochs, "history": history, "seconds": round(time.time() - started)})
    metrics = evaluate(net, test_samples, test_images, params) if test_samples else {}
    return net, {"test": metrics, "history": history, "seconds": round(time.time() - started)}


def export_onnx(net: TipNet, path: Path, size: int) -> None:
    net.eval()
    torch.onnx.export(
        Exported(net),
        (torch.zeros(1, 3, size, size),),
        str(path),
        input_names=["view"],
        output_names=["heat", "offset"],
        opset_version=18,
        dynamo=False,
    )


def baseline(test_samples: list[Sample], params: Params) -> dict | None:
    """The model in use, measured now like the new one: same volleys, same settings.
    The results kept with a run were measured on the test volleys of that day."""
    state = registry.published_state()
    if state is None or not test_samples:
        return None
    net = TipNet(pretrained=False)
    net.load_state_dict(state)
    size = params.input_size
    return evaluate(net, test_samples, [load_image(s, size) for s in test_samples], params)


def run(run_id: str) -> None:
    """Does the run `run_id`: reads its settings, trains, saves, and publishes if better."""
    record = registry.read_run(run_id)
    params = Params.model_validate(record["params"])
    registry.update_run(run_id, status="running")
    try:
        train_samples, test_samples = split(all_samples())
        if not train_samples:
            raise RuntimeError("No validated volley to learn from.")
        state = None
        if record["kind"] == "reinforce":
            state = registry.published_state() or registry.latest_state()
        net, result = train(
            train_samples,
            test_samples,
            params,
            state,
            reinforce=state is not None,
            progress=lambda info: registry.update_run(run_id, **info),
            stopped=lambda: registry.stop_requested(run_id),
        )
        folder = registry.run_directory(run_id)
        torch.save(net.state_dict(), folder / "model.pt")
        export_onnx(net, folder / "model.onnx", params.input_size)
        registry.update_run(
            run_id,
            status="done",
            result=result,
            volleys=sorted({s.volley for s in train_samples}),
            test_volleys=len({s.volley for s in test_samples}),
            samples=len(train_samples),
        )
        registry.publish_if_better(run_id, baseline(test_samples, params))
    except registry.Stopped:
        registry.update_run(run_id, status="stopped")
    except Exception as error:
        registry.update_run(run_id, status="failed", error=f"{type(error).__name__}: {error}")
        traceback.print_exc()
        sys.exit(1)


if __name__ == "__main__":
    run(sys.argv[1])
