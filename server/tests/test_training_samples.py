import json
from pathlib import Path

from app.training import samples


def write(root: Path, volley_id: str, **changes) -> Path:
    folder = root / "volleys" / volley_id
    folder.mkdir(parents=True)
    for name in ("entry-view.jpg", "dart-1-view.jpg", "dart-2-view.jpg"):
        (folder / name).write_bytes(b"\xff\xd8\xff")
    record = {
        "version": 2,
        "id": volley_id,
        "mark": "corrected",
        "darts": [
            {"tip": {"x": 10, "y": 20}, "origin": "hand"},
            {"tip": {"x": -30, "y": 5}, "origin": "hand"},
        ],
        "closed": False,
        "orderCertain": True,
        "view": {"size": 800, "spanMm": 400},
        "shots": {"entry": {"view": "entry-view.jpg"}, "validation": None},
        "throws": [
            {"signal": "hand", "shot": {"view": "dart-1-view.jpg"}},
            {"signal": "hand", "shot": {"view": "dart-2-view.jpg"}},
        ],
    } | changes
    (folder / "revision-001.json").write_text(json.dumps(record))
    return folder


def test_a_guided_volley_gives_a_sample_per_shot(tmp_path, monkeypatch):
    monkeypatch.setenv("DATA_DIR", str(tmp_path))
    write(tmp_path, "a")
    found = samples.all_samples()
    assert [s.shot for s in found] == ["dart-1", "dart-2", "entry"]
    assert [len(s.tips) for s in found] == [1, 2, 2]
    assert found[0].tips == ((10, 20),)
    assert (found[0].size, found[0].span) == (800, 400)


def test_unordered_volley_keeps_only_the_entry(tmp_path, monkeypatch):
    monkeypatch.setenv("DATA_DIR", str(tmp_path))
    write(tmp_path, "a", orderCertain=False)
    assert [s.shot for s in samples.all_samples()] == ["entry"]


def test_unknown_labels_are_left_out(tmp_path, monkeypatch):
    monkeypatch.setenv("DATA_DIR", str(tmp_path))
    write(tmp_path, "closed", closed=True)
    write(tmp_path, "zone", darts=[{"tip": {"x": 1, "y": 1}, "origin": "llm-zone"}])
    write(tmp_path, "miss", darts=[{"tip": None, "origin": "hand"}])
    assert samples.all_samples() == []


def test_a_later_revision_replaces_the_labels(tmp_path, monkeypatch):
    monkeypatch.setenv("DATA_DIR", str(tmp_path))
    folder = write(tmp_path, "a")
    later = {
        "version": 2,
        "mark": "corrected",
        "darts": [{"tip": {"x": 1, "y": 2}, "origin": "hand"}],
        "closed": False,
        "orderCertain": False,
    }
    (folder / "revision-002.json").write_text(json.dumps(later))
    found = samples.all_samples()
    assert [(s.shot, s.tips) for s in found] == [("entry", ((1, 2),))]


def test_the_split_depends_on_the_id_only():
    ids = [f"{n:08x}-0000-0000-0000-000000000000" for n in range(1000)]
    share = sum(samples.is_test(i) for i in ids) / len(ids)
    assert 0.1 < share < 0.2
    assert samples.is_test(ids[3]) == samples.is_test(ids[3])
