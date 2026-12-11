#!/usr/bin/env python3
"""
BGM 节奏分析与 60fps 节拍网格验收脚本（不依赖 librosa，纯 NumPy + SciPy + FFmpeg）
生成 promo-video/public/audio/beat_data.json
"""
from __future__ import annotations

import json
import subprocess
from pathlib import Path

import numpy as np
from scipy.signal import butter, sosfilt

ROOT_DIR = Path(__file__).resolve().parent.parent
BGM_PATH = ROOT_DIR / "public" / "audio" / "bgm-vox-ink-v3.mp3"
OUT_BEAT_DATA = ROOT_DIR / "public" / "audio" / "beat_data.json"

SR = 48000
FPS = 60
TARGET_BPM = 100.0
BEAT_SEC = 60.0 / TARGET_BPM
FRAMES_PER_BEAT = int(round(BEAT_SEC * FPS))  # 36


def decode_mono(mp3_path: Path) -> np.ndarray:
    res = subprocess.run(
        [
            "ffmpeg", "-hide_banner", "-loglevel", "error",
            "-i", str(mp3_path), "-f", "f32le", "-ac", "1", "-ar", str(SR), "-",
        ],
        capture_output=True,
        check=True,
    )
    return np.frombuffer(res.stdout, dtype=np.float32).astype(np.float64)


def band_rms_per_frame(y: np.ndarray, lo: float, hi: float) -> np.ndarray:
    sos = butter(4, [lo, hi], btype="bandpass", fs=SR, output="sos")
    filtered = sosfilt(sos, y)
    hop = SR // FPS  # 800 samples per frame @ 60fps
    n_frames = len(filtered) // hop
    frames = filtered[: n_frames * hop].reshape(n_frames, hop)
    return np.sqrt(np.mean(frames ** 2, axis=1) + 1e-12)


def main() -> None:
    if not BGM_PATH.exists():
        raise FileNotFoundError(f"BGM not found: {BGM_PATH}")

    y = decode_mono(BGM_PATH)
    duration_sec = len(y) / SR
    hop = SR // FPS
    n_frames = len(y) // hop
    total_rms = np.sqrt(np.mean(y[: n_frames * hop].reshape(n_frames, hop) ** 2, axis=1) + 1e-12)

    low_env = band_rms_per_frame(y, 35.0, 160.0)
    mid_env = band_rms_per_frame(y, 180.0, 2800.0)
    air_env = band_rms_per_frame(y, 2800.0, 8000.0)

    total_beats = int(round(duration_sec / BEAT_SEC))
    beats = []
    for b in range(min(80, total_beats)):
        t = b * BEAT_SEC
        f = b * FRAMES_PER_BEAT
        idx = min(n_frames - 1, f)
        beats.append({
            "beat": b,
            "bar": b // 4 + 1,
            "beat_in_bar": b % 4 + 1,
            "time_sec": round(t, 4),
            "frame_60fps": f,
            "rms_total": round(float(total_rms[idx]), 5),
            "rms_low": round(float(low_env[idx]), 5),
            "rms_mid": round(float(mid_env[idx]), 5),
            "rms_air": round(float(air_env[idx]), 5),
        })

    # 按 5 幕能量段汇总
    sections = [
        {"name": "Act1_OpeningManifesto", "beat_start": 0, "beat_end": 10},
        {"name": "Act2_LibrarySpotlight", "beat_start": 10, "beat_end": 18},
        {"name": "Act2_LightsOffAndSection", "beat_start": 18, "beat_end": 37},
        {"name": "Act3_ReadingAndLexicon", "beat_start": 37, "beat_end": 53},
        {"name": "Act4_WritingAndMock710", "beat_start": 53, "beat_end": 67},
        {"name": "Act5_CraftAndFinale", "beat_start": 67, "beat_end": 80},
    ]
    for sec in sections:
        slice_b = [x for x in beats if sec["beat_start"] <= x["beat"] < sec["beat_end"]]
        sec["mean_rms"] = round(float(np.mean([x["rms_total"] for x in slice_b])), 5) if slice_b else 0.0
        sec["mean_low"] = round(float(np.mean([x["rms_low"] for x in slice_b])), 5) if slice_b else 0.0

    data = {
        "file": BGM_PATH.name,
        "fps": FPS,
        "bpm": TARGET_BPM,
        "beat_sec": BEAT_SEC,
        "frames_per_beat": FRAMES_PER_BEAT,
        "total_beats": 80,
        "total_frames_60fps": 80 * FRAMES_PER_BEAT,
        "measured_duration_sec": round(duration_sec, 4),
        "sections": sections,
        "beats": beats,
    }
    OUT_BEAT_DATA.write_text(json.dumps(data, indent=2, ensure_ascii=False), encoding="utf-8")
    print(f"Wrote {OUT_BEAT_DATA} | sections={len(sections)} | beats={len(beats)}")
    for sec in sections:
        print(f"  {sec['name']:26s} | beats {sec['beat_start']:2d}-{sec['beat_end']:2d} | mean_rms={sec['mean_rms']:.5f} | mean_low={sec['mean_low']:.5f}")


if __name__ == "__main__":
    main()
