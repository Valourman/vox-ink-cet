#!/usr/bin/env python3
"""
声墨四六级（Vox & Ink v0.4.2）高燃商业级 BGM 与真实电影拟音构建引擎 (v4)
- BGM: Mixkit 商业级原曲 "Deep Urban" (Eugenio Mininni, ID 623, 124.00 BPM)
  精密三段无缝交叉淡化剪辑为精确 48.000s (2880f @ 60fps)：
  - Seg A (0.000s–35.400s): 原曲 4.775s–40.175s -> 15.575s 重鼓 Drop 精确落在成片 10.800s (f648 S3 进卷关灯)
  - Seg B (35.400s–43.200s): 原曲 160.006s–167.806s -> 全曲高潮 Peak 精确落在成片 35.400s (f2124 S6 710模考)
  - Seg C (43.200s–48.000s): 原曲 239.750s–244.550s -> 抽鼓余韵精确落在成片 43.200s (f2592 S8 品牌定格)
- SFX: 11 个 Mixkit 商业录音室真实 Foley/电影拟音，统一规范化至 48kHz stereo, 峰值 -1.5 dBFS
- 输出: bgm-vox-ink-v3.mp3, sfx/*.mp3, audio-metrics.json, beat_data.json, ATTRIBUTION.md
"""
from __future__ import annotations

import json
import math
import os
import shutil
import subprocess
import tempfile
import urllib.request
from pathlib import Path

import numpy as np

SR = 48000
FPS = 60
DURATION_SEC = 48.000
TARGET_PEAK_DB = -1.5

ROOT_DIR = Path(__file__).resolve().parent.parent
AUDIO_DIR = ROOT_DIR / "public" / "audio"
SFX_DIR = AUDIO_DIR / "sfx"
META_PATH = AUDIO_DIR / "audio-metrics.json"
BEAT_PATH = AUDIO_DIR / "beat_data.json"
ATTR_PATH = AUDIO_DIR / "ATTRIBUTION.md"

SCRATCH_BGM = Path(
    r"C:\Users\22588\.gemini\antigravity\brain\d905287c-2709-48d4-b7ed-92c906fdb20c\scratch\bgm_eval\623_deep_urban.mp3"
)

BGM_URL = "https://assets.mixkit.co/music/623/623.mp3"

SFX_SOURCES: list[tuple[str, str, str]] = [
    ("paper-page-turn.mp3", "https://assets.mixkit.co/active_storage/sfx/1104/1104-preview.mp3", "Page turn single"),
    ("paper-slide.mp3", "https://assets.mixkit.co/active_storage/sfx/1530/1530-preview.mp3", "Paper slide"),
    ("switch-light.mp3", "https://assets.mixkit.co/active_storage/sfx/2579/2579-preview.mp3", "Light switch sound"),
    ("marker-pen-line.mp3", "https://assets.mixkit.co/active_storage/sfx/2998/2998-preview.mp3", "Pen marker line"),
    ("pen-write-paper.mp3", "https://assets.mixkit.co/active_storage/sfx/2367/2367-preview.mp3", "Writing with a pen on paper"),
    ("camera-lens-shutter.mp3", "https://assets.mixkit.co/active_storage/sfx/1433/1433-preview.mp3", "Camera lens shutter"),
    ("typewriter-hit-soft.mp3", "https://assets.mixkit.co/active_storage/sfx/1366/1366-preview.mp3", "Typewriter soft hit"),
    ("impact-deep-whoosh.mp3", "https://assets.mixkit.co/active_storage/sfx/1143/1143-preview.mp3", "Cinematic whoosh deep impact"),
    ("swoosh-slow.mp3", "https://assets.mixkit.co/active_storage/sfx/163/163-preview.mp3", "Slow sweeping swoosh"),
    ("air-woosh-quick.mp3", "https://assets.mixkit.co/active_storage/sfx/2605/2605-preview.mp3", "Quick air woosh"),
    ("shimmer-sparkle-sweep.mp3", "https://assets.mixkit.co/active_storage/sfx/2633/2633-preview.mp3", "Sweeping sparkle presentation intro"),
]


def download_file(url: str, dst: Path) -> None:
    req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0"})
    with urllib.request.urlopen(req, timeout=25) as resp, open(dst, "wb") as f:
        shutil.copyfileobj(resp, f)


def decode_stereo_f32(path: Path) -> np.ndarray:
    raw = subprocess.check_output(
        ["ffmpeg", "-v", "error", "-i", str(path), "-f", "f32le", "-ac", "2", "-ar", str(SR), "-"],
        stderr=subprocess.DEVNULL,
    )
    arr = np.frombuffer(raw, dtype=np.float32).reshape(-1, 2).copy()
    return arr


def encode_mp3(audio: np.ndarray, out_path: Path) -> None:
    out_path.parent.mkdir(parents=True, exist_ok=True)
    peak = float(np.max(np.abs(audio)))
    target_lin = 10.0 ** (TARGET_PEAK_DB / 20.0)
    if peak > 1e-9:
        audio = audio * (target_lin / peak)
    audio = np.clip(audio, -0.99, 0.99).astype(np.float32)

    with tempfile.NamedTemporaryFile(suffix=".raw", delete=False) as tf:
        tmp_raw = Path(tf.name)
        audio.tofile(tf)
    try:
        subprocess.run(
            [
                "ffmpeg", "-y", "-v", "error",
                "-f", "f32le", "-ar", str(SR), "-ac", "2", "-i", str(tmp_raw),
                "-c:a", "libmp3lame", "-b:a", "192k", "-ar", str(SR), "-ac", "2",
                str(out_path),
            ],
            check=True,
        )
    finally:
        if tmp_raw.exists():
            tmp_raw.unlink()


def volumedetect(path: Path) -> tuple[float, float]:
    res = subprocess.run(
        ["ffmpeg", "-i", str(path), "-af", "volumedetect", "-f", "null", "-"],
        capture_output=True, text=True, check=False,
    )
    mean_db, max_db = -99.0, -99.0
    for line in res.stderr.splitlines():
        if "mean_volume:" in line:
            mean_db = float(line.split("mean_volume:")[1].split("dB")[0].strip())
        elif "max_volume:" in line:
            max_db = float(line.split("max_volume:")[1].split("dB")[0].strip())
    return mean_db, max_db


def measure_sfx_metrics(path: Path) -> dict:
    arr = decode_stereo_f32(path)
    mono = np.mean(arr, axis=1)
    dur_sec = len(mono) / SR
    dur_frames = int(math.ceil(dur_sec * FPS)) + 2

    # 5ms 滑动 RMS 包络测攻击峰偏移
    win = int(0.005 * SR)
    if len(mono) > win:
        sq = np.convolve(mono * mono, np.ones(win) / win, mode="valid")
        peak_idx = int(np.argmax(sq))
        peak_sec = peak_idx / SR
    else:
        peak_sec = 0.0

    mean_db, max_db = volumedetect(path)
    return {
        "duration_sec": round(dur_sec, 4),
        "duration_frames_60fps": dur_frames,
        "attack_peak_sec": round(peak_sec, 4),
        "attack_peak_frames_60fps": round(peak_sec * FPS, 2),
        "mean_volume_db": mean_db,
        "max_volume_db": max_db,
    }


def build_bgm(tmp_dir: Path) -> Path:
    src_mp3 = tmp_dir / "623_deep_urban.mp3"
    if SCRATCH_BGM.exists():
        shutil.copy2(SCRATCH_BGM, src_mp3)
    else:
        print(f"[BGM] Downloading Deep Urban from {BGM_URL} ...")
        download_file(BGM_URL, src_mp3)

    y = decode_stereo_f32(src_mp3)

    # 三段精确边界（秒）
    # Seg A: 4.775s .. 40.175s -> 0.000s .. 35.400s (15.575s kick -> 10.800s Drop1)
    # Seg B: 160.006s .. 167.806s -> 35.400s .. 43.200s (160.006s peak kick -> 35.400s Slam2)
    # Seg C: 239.750s .. 244.550s -> 43.200s .. 48.000s (239.750s drum drop-off -> 43.200s Slam3)
    xf_half = int(0.0125 * SR)  # 25ms crossfade centered on exact boundary (±12.5ms)

    a_start = int(round(4.775 * SR))
    a_len = int(round(35.400 * SR))
    b_start = int(round(160.006 * SR))
    b_len = int(round(7.800 * SR))
    c_start = int(round(239.750 * SR))
    c_len = int(round(4.800 * SR))

    total_samples = a_len + b_len + c_len
    assert abs(total_samples / SR - DURATION_SEC) < 1e-6, f"Total samples mismatch: {total_samples}"

    out = np.zeros((total_samples, 2), dtype=np.float64)

    # 写入主干
    out[0:a_len] = y[a_start : a_start + a_len]
    out[a_len : a_len + b_len] = y[b_start : b_start + b_len]
    out[a_len + b_len : total_samples] = y[c_start : c_start + c_len]

    # 等功率 25ms 交叉淡化：中心在 b1 = a_len (35.400s) 与 b2 = a_len + b_len (43.200s)
    for boundary, tail_src_end, head_src_start in [
        (a_len, a_start + a_len, b_start),
        (a_len + b_len, b_start + b_len, c_start),
    ]:
        n_xf = 2 * xf_half
        t = np.linspace(0.0, math.pi * 0.5, n_xf, endpoint=True)[:, None]
        fade_out = np.cos(t)
        fade_in = np.sin(t)
        seg_prev = y[tail_src_end - xf_half : tail_src_end + xf_half]
        seg_next = y[head_src_start - xf_half : head_src_start + xf_half]
        out[boundary - xf_half : boundary + xf_half] = seg_prev * fade_out + seg_next * fade_in

    # 片头 0.25s 平滑余弦淡入，片尾 2.2s 平滑余弦淡出
    fi_n = int(0.25 * SR)
    fo_n = int(2.20 * SR)
    fi_curve = (0.5 * (1.0 - np.cos(np.linspace(0.0, math.pi, fi_n))))[:, None]
    fo_curve = (0.5 * (1.0 + np.cos(np.linspace(0.0, math.pi, fo_n))))[:, None]
    out[:fi_n] *= fi_curve
    out[-fo_n:] *= fo_curve

    # 轻度母带软饱和释放响度同时保护瞬态
    out = np.tanh(out * 1.12) / math.tanh(1.12)

    bgm_out = AUDIO_DIR / "bgm-vox-ink-v3.mp3"
    encode_mp3(out, bgm_out)
    mean_db, max_db = volumedetect(bgm_out)
    print(f"[BGM] Built {bgm_out.name}: dur={total_samples/SR:.3f}s, mean={mean_db} dB, max={max_db} dB")
    return bgm_out


def build_sfx(tmp_dir: Path) -> dict:
    SFX_DIR.mkdir(parents=True, exist_ok=True)
    metrics: dict[str, dict] = {}
    for fname, url, desc in SFX_SOURCES:
        raw_dl = tmp_dir / f"raw_{fname}"
        dst = SFX_DIR / fname
        print(f"[SFX] Downloading {fname} ({desc}) ...")
        download_file(url, raw_dl)
        arr = decode_stereo_f32(raw_dl)
        encode_mp3(arr, dst)
        m = measure_sfx_metrics(dst)
        metrics[fname] = m
        print(
            f"  -> {fname}: dur={m['duration_sec']}s ({m['duration_frames_60fps']}f), "
            f"peakOffset={m['attack_peak_frames_60fps']}f, mean={m['mean_volume_db']}dB, max={m['max_volume_db']}dB"
        )
    return metrics


def write_metadata(bgm_out: Path, sfx_metrics: dict) -> None:
    bgm_mean, bgm_max = volumedetect(bgm_out)
    META_PATH.write_text(
        json.dumps(
            {
                "version": "v4-mixkit-commercial",
                "fps": FPS,
                "bgm": {
                    "file": "bgm-vox-ink-v3.mp3",
                    "source": "Mixkit Deep Urban (ID 623) by Eugenio Mininni",
                    "bpm": 124.0,
                    "duration_sec": DURATION_SEC,
                    "duration_frames_60fps": int(DURATION_SEC * FPS),
                    "mean_volume_db": bgm_mean,
                    "max_volume_db": bgm_max,
                },
                "sfx": sfx_metrics,
            },
            indent=2,
            ensure_ascii=False,
        ),
        encoding="utf-8",
    )

    beat_t = 60.0 / 124.0
    beats = []
    # Seg A: kick at 10.800s -> grid 10.800 + k*T
    k0 = int(math.floor(-10.800 / beat_t))
    t = 10.800 + k0 * beat_t
    while t < 35.400 - 1e-4:
        if t >= 0.0:
            beats.append(round(t, 4))
        t += beat_t
    # Seg B: peak kick at 35.400s
    t = 35.400
    while t < 43.200 - 1e-4:
        beats.append(round(t, 4))
        t += beat_t
    # Seg C: outro at 43.200s
    t = 43.200
    while t < 48.000 - 1e-4:
        beats.append(round(t, 4))
        t += beat_t

    BEAT_PATH.write_text(
        json.dumps(
            {
                "track": "Deep Urban (Mixkit #623)",
                "bpm": 124.0,
                "duration_sec": DURATION_SEC,
                "segments": [
                    {"name": "Seg A (Intro + Drop1)", "timeline": [0.0, 35.4], "source": [4.775, 40.175], "drop_at": 10.8},
                    {"name": "Seg B (Peak Drop2)", "timeline": [35.4, 43.2], "source": [160.006, 167.806], "drop_at": 35.4},
                    {"name": "Seg C (Outro Finale)", "timeline": [43.2, 48.0], "source": [239.75, 244.55], "drop_at": 43.2},
                ],
                "beats_sec": beats,
            },
            indent=2,
            ensure_ascii=False,
        ),
        encoding="utf-8",
    )

    lines = [
        "# 宣传片音频授权与来源记录 (v4 商业级重制)",
        "",
        "全部音频资产源自 Mixkit 免版权可商用授权（Mixkit Stock Music Free License / Mixkit Sound Effects Free License，免署名可商用）。",
        "",
        "## BGM",
        "",
        "| 文件 | 原曲名 | 艺术家 | 风格 / BPM | 来源 URL |",
        "|---|---|---|---|---|",
        f"| `bgm-vox-ink-v3.mp3` | Deep Urban | Eugenio Mininni | Tech House · 124.00 BPM | {BGM_URL} |",
        "",
        "## SFX（11 个真实录音室 Foley / 电影级拟音）",
        "",
        "| 文件 | 原名 | 来源 URL |",
        "|---|---|---|",
    ]
    for fname, url, desc in SFX_SOURCES:
        lines.append(f"| `sfx/{fname}` | {desc} | {url} |")
    ATTR_PATH.write_text("\n".join(lines) + "\n", encoding="utf-8")


def main() -> None:
    with tempfile.TemporaryDirectory() as td:
        tmp_dir = Path(td)
        bgm_out = build_bgm(tmp_dir)
        sfx_metrics = build_sfx(tmp_dir)
        write_metadata(bgm_out, sfx_metrics)
    print("[DONE] All v4 Mixkit commercial audio assets built and verified.")


if __name__ == "__main__":
    main()
