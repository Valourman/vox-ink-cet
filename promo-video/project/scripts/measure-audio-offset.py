"""
S5 音画对齐实测工具：
从 Remotion 渲出的试片 MP4 中提取 48kHz 单声道 PCM，
对已知尖锐 SFX 原文件做归一化互相关（Normalized Cross-Correlation），
测算 Remotion 4 + AAC 48kHz @ 24fps 编码封装引入的固定音轨输出偏移（samples / ms / frames）。
"""

import json
import subprocess
import sys
from pathlib import Path
import numpy as np


def decode_mono_48k(path: Path) -> np.ndarray:
    cmd = [
        "ffmpeg",
        "-v", "error",
        "-i", str(path),
        "-ac", "1",
        "-ar", "48000",
        "-f", "f32le",
        "-",
    ]
    raw = subprocess.check_output(cmd)
    return np.frombuffer(raw, dtype=np.float32)


def measure_cue(rendered: np.ndarray, sfx_path: Path, expected_from_frame: int, fps: int = 24) -> dict:
    ref = decode_mono_48k(sfx_path)
    sr = 48000
    # 只取原文件前 0.6s 的瞬态攻击段用于精确定位
    ref_len = min(len(ref), int(sr * 0.6))
    ref = ref[:ref_len]
    ref = ref - np.mean(ref)
    ref_norm = float(np.linalg.norm(ref)) + 1e-9

    expected_sample = int(round(expected_from_frame * sr / fps))
    search_pad = int(sr * 0.35)
    win_start = max(0, expected_sample - search_pad)
    win_end = min(len(rendered), expected_sample + search_pad + ref_len)
    segment = rendered[win_start:win_end]

    if len(segment) < ref_len:
        return {"error": "segment too short"}

    # FFT 互相关
    n_fft = 1 << int(np.ceil(np.log2(len(segment) + ref_len)))
    corr = np.fft.irfft(
        np.fft.rfft(segment, n_fft) * np.conj(np.fft.rfft(ref, n_fft)),
        n_fft,
    )[: len(segment) - ref_len + 1]

    # 局部能量归一化
    sq = segment.astype(np.float64) ** 2
    cs = np.concatenate(([0.0], np.cumsum(sq)))
    win_energy = np.sqrt(np.maximum(1e-12, cs[ref_len:] - cs[:-ref_len]))
    ncc = corr / (win_energy * ref_norm)

    best_idx = int(np.argmax(ncc))
    best_score = float(ncc[best_idx])
    actual_sample = win_start + best_idx
    lag_samples = actual_sample - expected_sample
    lag_ms = lag_samples * 1000.0 / sr
    lag_frames = lag_samples * fps / sr

    return {
        "sfx": sfx_path.name,
        "expected_from_frame": expected_from_frame,
        "lag_samples": lag_samples,
        "lag_ms": round(lag_ms, 2),
        "lag_frames_at_24fps": round(lag_frames, 3),
        "ncc_score": round(best_score, 4),
    }


def main() -> None:
    if len(sys.argv) < 4:
        print("Usage: python measure-audio-offset.py <rendered.mp4> <sfx_dir> <cues_json>")
        sys.exit(1)

    mp4 = Path(sys.argv[1])
    sfx_dir = Path(sys.argv[2])
    raw_cues = sys.argv[3]
    if Path(raw_cues).exists():
        cues = json.loads(Path(raw_cues).read_text(encoding="utf-8"))
    else:
        cues = json.loads(raw_cues)

    rendered = decode_mono_48k(mp4)
    results = []
    for cue in cues:
        p = sfx_dir / cue["file"]
        if not p.exists():
            continue
        res = measure_cue(rendered, p, int(cue["from"]), fps=24)
        results.append(res)

    valid = [r["lag_frames_at_24fps"] for r in results if r.get("ncc_score", 0) > 0.15]
    summary = {
        "rendered_file": str(mp4),
        "fps": 24,
        "sample_rate": 48000,
        "measurements": results,
        "median_lag_frames": round(float(np.median(valid)), 3) if valid else None,
        "recommended_offset_frames": int(round(float(np.median(valid)))) if valid else 0,
    }
    print(json.dumps(summary, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
