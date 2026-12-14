"""Reproduce notebook cells 63–66, 163–167, 195–213 on CPU."""
import argparse
import hashlib
import io
import json
import struct
from datetime import UTC, datetime
from pathlib import Path
from zipfile import ZipFile

import numpy as np
import torch
import torch_geometric
import sklearn
from sklearn.model_selection import train_test_split
from sklearn.preprocessing import StandardScaler
from torch import nn
from torch_geometric.nn import GATConv

ROOT = Path(__file__).resolve().parents[1]
FEATURES = (2, 3, 4, 7, 8, 9, 11, 12, 14)
SENSORS = [f"s_{sensor}" for sensor in FEATURES]
NODES = ("T24", "T30", "T50", "P30", "Nf", "Nc", "Ps30", "Phi", "NRc")
# Insertion order from notebook cells 95 and 165 (NetworkX undirected graph).
LINKS = (
    ("T24", "T30"), ("T30", "P30"), ("P30", "Ps30"), ("T30", "T50"),
    ("Nf", "Nc"), ("Nc", "NRc"), ("Nc", "T50"), ("P30", "Phi"), ("Phi", "T50"),
)
WINDOW, CAP = 10, 125
SCALER_HASH = "a977580c7b0291593508e6f8c023f0d555d2b3e663575441194aa6694760c271"
WEIGHTS_HASH = "553a070e2a258ad0cfea39a9c159b07dccb05eacea51cdb5b94ae330c563463c"
PREVIEW_CASES = (("test", 1), ("test", 2), ("test", 3))


def digest(data):
    return hashlib.sha256(data).hexdigest()


def graph():
    neighbors = {node: [] for node in NODES}
    for left, right in LINKS:
        neighbors[left].append(right)
        neighbors[right].append(left)
    return torch.tensor([
        (i, NODES.index(target)) for i, node in enumerate(NODES) for target in neighbors[node]
    ], dtype=torch.long).T.contiguous()


class LatentRul(nn.Module):
    def __init__(self):
        super().__init__()
        self.gat = GATConv(1, 8, heads=1)
        self.gru = nn.GRU(72, 32, batch_first=True)
        self.decoder = nn.Linear(32, 1)
        self.register_buffer("edge_index", graph(), persistent=False)

    def forward(self, x):
        batch, steps, sensors = x.shape
        offsets = torch.arange(batch * steps, device=x.device)
        offsets = offsets.repeat_interleave(self.edge_index.shape[1]) * sensors
        edges = self.edge_index.repeat(1, batch * steps) + offsets.unsqueeze(0)
        spatial = self.gat(x.reshape(-1, 1), edges).reshape(batch, steps, 72)
        sequence, _ = self.gru(spatial)
        return self.decoder(sequence[:, -1, :]).squeeze(1)


def load_scaler(path):
    """Read fixed, reviewed primitive byte fields from this exact joblib export."""
    data = path.read_bytes()
    if digest(data) != SCALER_HASH:
        raise ValueError("Unknown scaler artifact. Review its layout before extracting numeric fields.")
    # Position of each string opcode was inspected with pickletools.genops.
    positions = (472, 478, 484, 490, 496, 502, 508, 515, 522)
    names = [data[p + 2:p + 2 + data[p + 1]].decode("ascii") for p in positions]
    if names != SENSORS:
        raise ValueError("Unexpected scaler feature order")
    count = struct.unpack_from("<q", data, 656)[0]
    mean, variance, scale = (np.array(struct.unpack_from("<9d", data, p)) for p in (752, 880, 1008))
    if count != 4004 or not np.allclose(scale ** 2, variance, rtol=1e-12) or np.any(scale <= 0):
        raise ValueError("Unexpected scaler values")
    return count, mean, variance, scale


def read_inputs(archive_bytes):
    files = {}
    with ZipFile(io.BytesIO(archive_bytes)) as archive:
        for name in ("train_FD001.txt", "test_FD001.txt", "RUL_FD001.txt"):
            entries = [entry for entry in archive.infolist() if Path(entry.filename).name == name]
            if len(entries) != 1 or entries[0].file_size > 10_000_000:
                raise ValueError(f"Unexpected archive entry for {name}")
            files[name] = archive.read(entries[0])
    return files


def verify_workbook(path, raw_train):
    from openpyxl import load_workbook

    source = path.read_bytes()
    workbook = load_workbook(io.BytesIO(source), read_only=True, data_only=True)
    try:
        rows = workbook.worksheets[0].values
        columns = ("unit_number", "time_cycles", "setting_1", "setting_2", "setting_3",
                   *(f"s_{i}" for i in range(1, 22)))
        if next(rows) != columns:
            raise ValueError("Workbook columns do not match the notebook")
        values = np.asarray(list(rows), dtype=np.float64)
        mirror = np.loadtxt(io.BytesIO(raw_train))
        if not np.array_equal(values, mirror):
            raise ValueError("Workbook rows do not exactly match the mirrored training file")
    finally:
        workbook.close()
    return digest(source)


def units_from(data, expected_rows):
    rows = np.loadtxt(io.BytesIO(data))
    if rows.shape != (expected_rows, 26) or not np.isfinite(rows).all():
        raise ValueError("Unexpected FD001 data shape or non-finite reading")
    if not np.array_equal(np.unique(rows[:, 0]), np.arange(1, 101)):
        raise ValueError("Expected FD001 units 1 through 100")
    units = {}
    for unit in dict.fromkeys(map(int, rows[:, 0])):
        series = rows[rows[:, 0] == unit]
        series = series[np.argsort(series[:, 1])]
        if not np.array_equal(series[:, 1], np.arange(1, len(series) + 1)):
            raise ValueError(f"Missing, duplicate, or invalid cycle in unit {unit}")
        units[unit] = series
    return units


def predict(model, units, mean, scale):
    forecasts = {}
    for unit, rows in units.items():
        sensor_rows = rows[:, [4 + sensor for sensor in FEATURES]]
        scaled = (sensor_rows - mean) / scale
        windows = np.lib.stride_tricks.sliding_window_view(scaled, WINDOW, axis=0)
        tensor = torch.from_numpy(np.ascontiguousarray(windows.transpose(0, 2, 1), dtype=np.float32))
        with torch.inference_mode():
            values = torch.cat([(model(batch) * CAP).clamp(0, CAP) for batch in tensor.split(64)]).numpy()
        if not np.isfinite(values).all():
            raise ValueError(f"Non-finite prediction for unit {unit}")
        forecasts[unit] = values
    return forecasts


def metrics(labelled_predictions, terminal_only=False):
    errors = np.concatenate([pred - truth for pred, truth in labelled_predictions])
    return {
        "comparison": "terminal-cycle" if terminal_only else "all-eligible-windows",
        "count": len(errors),
        "mae": round(float(np.abs(errors).mean()), 6),
        "rmse": round(float(np.sqrt(np.mean(errors ** 2))), 6),
    }


def evaluate(archive, weights, settings, scaler, expected_sha):
    archive_hash = digest(archive)
    if archive_hash != expected_sha:
        raise ValueError("Archive SHA-256 does not match the supplied digest")
    if digest(weights) != WEIGHTS_HASH:
        raise ValueError("Unexpected RUL weight artifact")
    if (settings["sensors"], settings["window_size"], settings["rul_cap"]) != (SENSORS, WINDOW, CAP):
        raise ValueError("Settings do not match the notebook")
    if set(map(frozenset, settings["graph_edges"])) != set(map(frozenset, LINKS)):
        raise ValueError("Graph settings do not match the notebook")
    if len(settings["graph_edges"]) != len(LINKS):
        raise ValueError("Expected nine graph edges")

    files = read_inputs(archive)
    train = units_from(files["train_FD001.txt"], 20631)
    test = units_from(files["test_FD001.txt"], 13096)
    terminal = np.loadtxt(io.BytesIO(files["RUL_FD001.txt"]))
    if terminal.shape != (100,) or not np.all((terminal >= 0) & (terminal == np.floor(terminal))):
        raise ValueError("Expected a non-negative integer terminal label for each NASA test unit")

    notebook_train, held_out = train_test_split(list(train), test_size=0.20, random_state=42)
    notebook_train, notebook_validation = train_test_split(notebook_train, test_size=0.20, random_state=42)
    fitted_units = set(notebook_train)
    if (len(fitted_units), len(notebook_validation), len(held_out)) != (64, 16, 20) or any((
        fitted_units.intersection(notebook_validation), fitted_units.intersection(held_out),
        set(notebook_validation).intersection(held_out),
    )):
        raise ValueError("Notebook split is invalid")

    count, mean, variance, scale = scaler
    healthy = np.concatenate([rows[:int(len(rows) * 0.3)] for unit, rows in train.items()
                              if unit in fitted_units])
    fit = StandardScaler().fit(healthy[:, [4 + sensor for sensor in FEATURES]])
    if fit.n_samples_seen_ != count or not all(
        np.allclose(actual, saved, rtol=1e-10, atol=1e-12)
        for actual, saved in ((fit.mean_, mean), (fit.var_, variance), (fit.scale_, scale))
    ):
        raise ValueError("Mirror data and reconstructed notebook split do not reproduce the saved scaler")

    model = LatentRul()
    model.load_state_dict(torch.load(io.BytesIO(weights), map_location="cpu", weights_only=True), strict=True)
    model.eval()
    report = {
        "archiveSha256": archive_hash,
        "memberSha256": {name: digest(data) for name, data in files.items()},
        "weightsSha256": WEIGHTS_HASH,
        "scalerSha256": SCALER_HASH,
        "healthyTrainingRows": count,
        "features": SENSORS,
        "operatingSettingsUsedAsFeatures": False,
        "window": WINDOW,
        "cap": CAP,
        "notebookSplit": {"train": sorted(notebook_train), "validation": sorted(notebook_validation),
                          "heldOut": sorted(held_out)},
        "runtime": {"torch": torch.__version__, "torchGeometric": torch_geometric.__version__,
                    "numpy": np.__version__, "scikitLearn": sklearn.__version__},
    }
    artifacts, samples = {}, []
    model_info = {"name": "LATENT GAT + GRU RUL", "version": WEIGHTS_HASH}
    for split, units in (("train", train), ("test", test)):
        forecasts = predict(model, units, mean, scale)
        truth = {unit: np.minimum(CAP, len(rows) - rows[WINDOW-1:, 1] +
                                 (terminal[unit-1] if split == "test" else 0))
                 for unit, rows in units.items()}
        if split == "train":
            for label, selected in (("notebookValidation", notebook_validation), ("notebookHeldOut", held_out)):
                report[label] = metrics([(forecasts[unit], truth[unit]) for unit in selected])
        else:
            report["nasaTestTerminalCapped"] = metrics(
                [(values[-1:], truth[unit][-1:]) for unit, values in forecasts.items()], terminal_only=True)
            report["nasaTestTerminalUncapped"] = metrics(
                [(values[-1:], terminal[unit-1:unit]) for unit, values in forecasts.items()], terminal_only=True)
        artifacts[split] = {
            "schemaVersion": 1,
            "identity": {"datasetId": "nasa-cmapss", "archiveSha256": archive_hash, "subset": "FD001", "split": split},
            "model": model_info,
            "units": {unit: [round(float(value), 6) for value in values] for unit, values in forecasts.items()},
            "firstCycle": WINDOW,
        }
        for case_split, unit in PREVIEW_CASES:
            if split != case_split:
                continue
            rows = units[unit]
            last = rows[-1]
            samples.append({
                "id": f"FD001-{split}-{unit}-{int(last[1])}",
                "input": {**artifacts[split]["identity"], "unitId": unit, "cycle": int(last[1])},
                "model": model_info,
                "rul": artifacts[split]["units"][unit][-1],
                "readings": {f"s_{sensor}": float(last[4 + sensor]) for sensor in FEATURES},
            })
    return report, artifacts, samples


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    for argument in ("archive", "weights", "settings", "scaler"):
        parser.add_argument(f"--{argument}", required=True, type=Path)
    parser.add_argument("--archive-sha256", required=True)
    parser.add_argument("--workbook", type=Path, help="Check all notebook workbook rows against the archive")
    parser.add_argument("--output", default=ROOT, type=Path, help="Output root (defaults to checkout)")
    args = parser.parse_args()
    torch.set_num_threads(2)
    archive = args.archive.read_bytes()
    if digest(archive) != args.archive_sha256:
        raise ValueError("Archive SHA-256 does not match the supplied digest")
    workbook_hash = (verify_workbook(args.workbook, read_inputs(archive)["train_FD001.txt"])
                     if args.workbook else None)
    report, artifacts, samples = evaluate(archive, args.weights.read_bytes(),
                                         json.loads(args.settings.read_bytes()), load_scaler(args.scaler),
                                         args.archive_sha256)
    if workbook_hash:
        report["workbookComparison"] = {"sha256": workbook_hash, "exactNumericMatch": True, "rows": 20631}
    asset_dir = args.output / "public/data/rul"
    report_dir = args.output / "ml"
    shared_dir = args.output / "shared"
    for directory in (asset_dir, report_dir, shared_dir):
        directory.mkdir(parents=True, exist_ok=True)
    manifest = {
        "archiveSha256": report["archiveSha256"], "modelVersion": report["weightsSha256"],
        "timestamp": datetime.now(UTC).isoformat(timespec="seconds"), "splits": {},
    }
    for split, artifact in artifacts.items():
        payload = (json.dumps(artifact, separators=(",", ":")) + "\n").encode()
        (asset_dir / f"FD001-{split}.json").write_bytes(payload)
        manifest["splits"][split] = digest(payload)
    (shared_dir / "fd001-prediction-manifest.json").write_text(json.dumps(manifest, indent=2) + "\n")
    (shared_dir / "fd001-samples.json").write_text(json.dumps(samples, indent=2) + "\n")
    contents = json.dumps(report, indent=2) + "\n"
    (report_dir / "evaluation.json").write_text(contents)
    print(contents)


if __name__ == "__main__":
    main()
