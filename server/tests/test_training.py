import json
import random
from pathlib import Path

import pytest
from PIL import Image, ImageDraw

torch = pytest.importorskip("torch")

from app.training import model, registry, samples, trainer  # noqa: E402
from app.training.params import Params, Settings  # noqa: E402

SPAN = 400
SIZE = 200


def view(path: Path, tips: list[tuple[float, float]]) -> None:
    image = Image.new("RGB", (SIZE, SIZE), (200, 190, 170))
    draw = ImageDraw.Draw(image)
    for x, y in tips:
        px, py = (x / SPAN + 0.5) * SIZE, (y / SPAN + 0.5) * SIZE
        draw.ellipse((px - 4, py - 4, px + 4, py + 4), fill=(20, 20, 20))
    image.save(path, "JPEG")


def volley(root: Path, number: int, rng: random.Random) -> None:
    identifier = f"{number:08x}-0000-0000-0000-000000000000"
    folder = root / "volleys" / identifier
    folder.mkdir(parents=True)
    tips = [(rng.uniform(-150, 150), rng.uniform(-150, 150)) for _ in range(rng.randint(1, 3))]
    view(folder / "entry-view.jpg", tips)
    record = {
        "version": 2,
        "id": identifier,
        "mark": "corrected",
        "darts": [{"tip": {"x": x, "y": y}, "origin": "detected"} for x, y in tips],
        "closed": False,
        "view": {"size": SIZE, "spanMm": SPAN},
        "shots": {"entry": {"view": "entry-view.jpg"}},
    }
    (folder / "revision-001.json").write_text(json.dumps(record))


@pytest.fixture
def data(tmp_path, monkeypatch):
    monkeypatch.setenv("DATA_DIR", str(tmp_path))
    rng = random.Random(3)
    for number in range(60):
        volley(tmp_path, number, rng)
    # The weights are not downloaded in the tests.
    monkeypatch.setattr(trainer, "TipNet", lambda pretrained=True: model.TipNet(pretrained=False))
    return tmp_path


def test_targets_and_decode_agree():
    tips = [[(12.5, -33.0), (-80.0, 41.0)]]
    heat, offset, _ = model.targets(tips, 128, SPAN, 1.5)
    found = model.decode(heat, offset, SPAN, 0.5)[0]
    assert sorted((round(x, 3), round(y, 3)) for x, y, _ in found) == sorted(tips[0])


def test_the_network_learns_to_find_dots(data):
    params = Params(input_size=160, epochs=12, freeze_epochs=0, batch_size=8, shift=4, threads=2, learning_rate=0.003)
    train, test = samples.split(samples.all_samples())
    assert train and test
    net, result = trainer.train(train, test, params, None, False, lambda info: None)
    assert result["history"][-1]["loss"] < result["history"][0]["loss"]
    assert net is not None


def test_a_run_trains_saves_and_publishes(data):
    settings = Settings(params=Params(input_size=160, epochs=4, freeze_epochs=0, threads=2, shift=0))
    registry.write_settings(settings)
    record = {
        "id": "r1", "kind": "scratch", "trigger": "test", "status": "queued", "created": "x",
        "params": settings.params.model_dump(mode="json"),
    }
    registry.run_directory("r1").mkdir(parents=True)
    (registry.run_directory("r1") / "run.json").write_text(json.dumps(record))
    trainer.run("r1")
    run = registry.read_run("r1")
    assert run["status"] == "done"
    assert (registry.run_directory("r1") / "model.onnx").stat().st_size > 1000
    assert registry.published_run() == "r1"
    assert registry.new_volleys() == 0


def test_a_run_is_compared_with_the_model_in_use_measured_now(data):
    for name, f1 in (("a", 0.9), ("b", 0.5), ("c", 0.6)):
        folder = registry.run_directory(name)
        folder.mkdir(parents=True)
        (folder / "run.json").write_text(json.dumps(
            {"id": name, "status": "done", "result": {"test": {"f1": f1, "error_mm": 2}}}))
    assert registry.publish_if_better("a")
    # The model in use scored 0.9 when it ended; on today's volleys it scores 0.7.
    assert not registry.publish_if_better("b", {"f1": 0.7, "error_mm": 2})
    assert registry.published_run() == "a"
    assert not registry.publish_if_better("c", {"f1": 0.6, "error_mm": 2})
    assert registry.publish_if_better("c", {"f1": 0.55, "error_mm": 2})
    assert registry.published_run() == "c"


def test_a_damaged_history_is_not_replaced(data):
    registry.directory().mkdir(parents=True)
    (registry.directory() / "published.json").write_text("{not json")
    folder = registry.run_directory("a")
    folder.mkdir(parents=True)
    (folder / "run.json").write_text(json.dumps({"id": "a", "status": "done"}))
    with pytest.raises(ValueError):
        registry.publish("a", "test")
    assert (registry.directory() / "published.json").read_text() == "{not json"


def test_a_stopped_or_failed_run_does_not_start_again_by_itself(data):
    registry.write_settings(Settings(every=5))
    first = registry.start("scratch", "test")
    registry.update_run(first["id"], status="done", result={"test": {"f1": 0.5, "error_mm": 2}})
    registry.publish(first["id"], "test")
    assert registry.new_volleys() == 0
    # Volleys come: a reinforcement starts, fails, and does not start again.
    rng = random.Random(9)
    for number in range(100, 140):
        volley(data, number, rng)
    assert registry.new_volleys() >= 5
    run = registry.maybe_reinforce()
    assert run is not None
    registry.update_run(run["id"], status="failed", error="boom")
    assert registry.new_volleys() == 0
    assert registry.maybe_reinforce() is None


def test_two_runs_asked_in_the_same_second_keep_their_own_id(data):
    one = registry.start("scratch", "a")
    registry.update_run(one["id"], status="stopped")
    two = registry.start("scratch", "b")
    assert one["id"] != two["id"]
    assert registry.read_run(one["id"])["status"] == "stopped"


def test_a_worker_leaves_a_run_cancelled_in_the_meantime(data):
    run = registry.start("scratch", "a")
    registry.update_run(run["id"], status="stopped")
    assert not registry.claim(run["id"])
    assert registry.read_run(run["id"])["status"] == "stopped"


def test_a_hand_entered_volley_gives_no_entry_shot(tmp_path, monkeypatch):
    from test_training_samples import write

    monkeypatch.setenv("DATA_DIR", str(tmp_path))
    write(tmp_path, "a", orderCertain=False, throws=None)
    assert samples.all_samples() == []
    write(tmp_path, "b", orderCertain=False, throws=None,
          darts=[{"tip": {"x": 1, "y": 2}, "origin": "detected"}])
    assert [s.shot for s in samples.all_samples()] == ["entry"]


def test_the_worker_does_the_waiting_run(data, monkeypatch):
    from app.training import worker

    registry.write_settings(Settings())
    record = registry.start("scratch", "test")
    done = []

    class Child:
        def wait(self, timeout=None):
            # What the trainer does, without the training.
            registry.update_run(record["id"], status="done", result={"test": {}})
            done.append(1)
            return 0

    seen = {}
    monkeypatch.setattr(worker.subprocess, "Popen", lambda command, env: seen.update(command=command, env=env) or Child())
    assert worker.work(registry.next_queued()) == 0
    assert seen["command"][-2:] == ["app.training.trainer", record["id"]]
    assert seen["env"]["TORCH_HOME"].endswith("training/torch")
    assert registry.read_run(record["id"])["status"] == "done"
    assert registry.next_queued() is None


def test_the_worker_marks_a_run_of_a_worker_that_is_gone(data):
    from app.training import worker

    registry.write_settings(Settings())
    record = registry.start("scratch", "test")
    registry.update_run(record["id"], status="running")
    worker.interrupt_stale()
    assert registry.read_run(record["id"])["status"] == "interrupted"
