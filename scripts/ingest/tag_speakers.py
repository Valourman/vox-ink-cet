"""基于纯本地声学特征 (FFT-YIN F0 + MFCC + 频谱包络) 与 GMM-EM 的男女声说话人标定脚本。

特性：
1. resolve_audio_path() 支持 .opus / .m4a / .mp3 自动兜底，覆盖全库 86 套音频。
2. 强制将非长对话 Section (CET4 A/C, CET6 B/C) 的 speaker 清为 NULL。
3. 长对话 Section (CET4 B, CET6 A) 内彻底清理 Directions 全部续句、Conversation 1/2 标头、
   Questions X to Y 导语、Question N 标头与读题区提问句，全部置 NULL。
4. 按「单篇对话 (Conversation 1 / Conversation 2)」独立切分与聚类，绝不混聚。
5. 对每句 (>360ms 首尾各裁 35ms) 用纯 PyAV + NumPy 提取：
   - FFT 加速精确 YIN (CMNDF) + 抛物线插值 F0 (60-340Hz)，按清晰度加权的 log(F0) p20/p50/p75
   - 20 维 MFCC 均值 + 频谱包络比
   - 加权 2-Cluster K-Means++ (20 次) + Diagonal GMM EM (15 轮)
   - 无 YIN 帧短句使用 MFCC 对角高斯似然分类
6. 极性判定与交叉验证：
   - 簇级加权中位 F0 低者=M、高者=W
   - 加载 44 套官方 *_transcript.txt（解析行首及行内 M:/W:/Man:/Woman:，覆盖率 >=0.65 且非双人粘连行直接赋予真值并核验极性）
   - 结合 questions.explanation 【定位】中的 M:/W: 做交叉验证，delta_f0 < 15Hz 或冲突时输出告警
7. 对极短低置信度句 (<6 活跃帧或 <450ms 且后验 <0.72) 结合前句 '?' 与典型短应答做轻度切换平滑。
8. 支持同步更新 assets/processed/**/*.aligned.json 中的 speaker 字段。

用法：
  scripts/.venv/Scripts/python.exe scripts/ingest/tag_speakers.py [--db path] [--dry-run] [--force] [--only 2025-12-set1] [--benchmark] [--sync-aligned]
"""

from __future__ import annotations

import argparse
import json
import math
import os
import re
import sqlite3
import subprocess
import sys
from pathlib import Path
from typing import Any

import av
import numpy as np

ROOT = Path(__file__).resolve().parents[2]

# 考场指令 / 结构提示 / 标头：不应标为男声或女声
INSTRUCTION_RE = re.compile(
    r"^\s*(?:"
    r"College English Test|Band\s+[46]\b|Part\s+(?:\d|I{1,3})\b|Section\s+[A-C]\b|Directions\b|"
    r"In this section|At the end of|Both the conversation|Both the news|Both the passage|"
    r"After you hear|Then mark|The recordings? will be played|You will hear|"
    r"Conversation\s+(?:One|Two|\d+|when\b)|Passage\s+(?:One|Two|\d+)|"
    r"News\s+Report\s+(?:One|Two|Three|\d+)|Recording\s+(?:One|Two|Three|\d+)|"
    r"Questions?\s+\d+\s*(?:to|through|[-–])\s*\d+|"
    r"Question\s+\d+\b|That's the end|This is the end|听力考试|"
    r"answer\.?$|listening comprehension\.?$|^\d+\.?$"
    r")",
    re.IGNORECASE,
)

# 考场读题提问句特征（仅在读题区/孤立碎片中拦截，避免误杀对话正文中的正常问句）
EXAM_QUESTION_STEM_RE = re.compile(
    r"^\s*(?:What\s+do\s+we\s+learn|What\s+does\s+the\s+(?:man|woman|speaker)|"
    r"Why\s+did\s+the\s+(?:man|woman|speaker)|How\s+did\s+the\s+(?:man|woman|speaker)|"
    r"Where\s+(?:are|did)\s+the\s+(?:two\s+)?speakers|What\s+is\s+the\s+(?:man|woman|conversation)\b)",
    re.IGNORECASE,
)

# 考场 Directions 被 ASR 拆成多段时的续句特征
INSTRUCTION_CONT_RE = re.compile(
    r"(?:you will hear|at the end of each|will be spoken only once|must choose the best answer|"
    r"four choices marked|corresponding letter|answer sheet\s*[12]|single line through the cent(?:er|re)|"
    r"listening comprehension|now let's begin|both the conversation and the questions)",
    re.IGNORECASE,
)

CONV_HEADER_RE = re.compile(
    r"^\s*(?:Now\s+)?Conversation\s+(?:One|Two|1|2|when)\b[\s\.\?!,]*$",
    re.IGNORECASE,
)
CONV_START_RE = re.compile(
    r"^\s*Conversation\s+(?:One|Two|1|2|when)\b",
    re.IGNORECASE,
)
_NUM_WORDS = {
    "one": 1, "two": 2, "three": 3, "four": 4, "five": 5, "six": 6,
    "seven": 7, "eight": 8, "nine": 9, "ten": 10, "eleven": 11, "twelve": 12,
    "thirteen": 13, "fourteen": 14, "fifteen": 15, "sixteen": 16,
    "seventeen": 17, "eighteen": 18, "nineteen": 19, "twenty": 20,
    "twenty-one": 21, "twenty-two": 22, "twenty-three": 23, "twenty-four": 24, "twenty-five": 25,
}
_NUM_PAT = r"(?:\d+|" + "|".join(_NUM_WORDS.keys()) + r")"

QUESTIONS_RANGE_RE = re.compile(
    rf"^\s*Questions?\s+({_NUM_PAT})\s*(?:to|through|[-–])\s*({_NUM_PAT})\b",
    re.IGNORECASE,
)
QUESTION_NO_RE = re.compile(rf"^\s*Question\s+({_NUM_PAT})\b", re.IGNORECASE)


def _parse_num_token(tok: str) -> int | None:
    t = tok.strip().lower()
    if t.isdigit():
        return int(t)
    return _NUM_WORDS.get(t)
PREFIX_RE = re.compile(r"^\s*(?:M|W|Man|Woman|Male|Female|Narrator)\s*[:：]\s*(.*)$", re.IGNORECASE)
SPEAKER_TAG_RE = re.compile(r"(?:^|(?<=\s))(M|W|Man|Woman)\s*[:：]\s*", re.IGNORECASE)

SHORT_REPLY_RE = re.compile(
    r"^(?:yes|no|yeah|yep|nope|sure|okay|ok|right|really|why|what|well|oh|ah|"
    r"thanks|thank you|of course|i see|not really|all right|alright|good|fine|great|"
    r"no,?\s*sir|yes,?\s*sir|no,?\s*ma'am|yes,?\s*ma'am|maybe|perhaps|certainly|definitely)\b",
    re.IGNORECASE,
)


def default_db_path() -> Path:
    if sys.platform == "win32":
        app_data = os.environ.get("APPDATA") or str(Path.home() / "AppData" / "Roaming")
        return Path(app_data) / "cet6-listening-trainer" / "cet6.db"
    if sys.platform == "darwin":
        return Path.home() / "Library" / "Application Support" / "cet6-listening-trainer" / "cet6.db"
    cfg = os.environ.get("XDG_CONFIG_HOME") or str(Path.home() / ".config")
    return Path(cfg) / "cet6-listening-trainer" / "cet6.db"


def resolve_audio_path(level: str, rel_path: str) -> Path | None:
    lv = "cet4" if level.upper() == "CET4" else "cet6"
    p = ROOT / "assets" / "raw" / lv / rel_path
    if p.exists():
        return p
    for ext in (".opus", ".m4a", ".mp3"):
        cand = p.with_suffix(ext)
        if cand.exists():
            return cand
    return None


def resolve_aligned_json_path(level: str, year: int, month: int, set_no: int) -> Path | None:
    sub = "cet4" if level.upper() == "CET4" else "cet6"
    ym = f"{year}-{month:02d}"
    candidates = [
        ROOT / "assets" / "processed" / sub / ym / f"set{set_no}.aligned.json",
        ROOT / "assets" / "processed" / ym / f"set{set_no}.aligned.json",
    ]
    for c in candidates:
        if c.exists():
            return c
    return None


def resolve_transcript_txt_path(level: str, year: int, month: int, set_no: int) -> Path | None:
    sub = "cet4" if level.upper() == "CET4" else "cet6"
    p = ROOT / "assets" / "raw" / sub / f"{year}-{month:02d}" / f"set{set_no}_transcript.txt"
    return p if p.exists() else None


def decode_mono_16k(audio_path: Path, max_end_ms: int | None = None) -> np.ndarray:
    """用 PyAV 解码音频为 16kHz 单声道 float32 numpy 数组（支持 max_end_ms 提前截断，失败时退回 ffmpeg）。"""
    chunks: list[np.ndarray] = []
    max_samples = int((max_end_ms + 2000) * 16) if max_end_ms is not None else None
    decoded_samples = 0
    container = None
    try:
        container = av.open(str(audio_path))
        stream = container.streams.audio[0]
        resampler = av.AudioResampler(format="flt", layout="mono", rate=16000)
        for packet in container.demux(stream):
            try:
                for frame in packet.decode():
                    for f in resampler.resample(frame):
                        arr = f.to_ndarray().reshape(-1)
                        chunks.append(arr)
                        decoded_samples += len(arr)
            except Exception:
                continue
            if max_samples is not None and decoded_samples >= max_samples:
                break
        if chunks:
            return np.concatenate(chunks).astype(np.float32, copy=False)
    except Exception:
        pass
    finally:
        if container is not None:
            try:
                container.close()
            except Exception:
                pass

    try:
        proc = subprocess.run(
            ["ffmpeg", "-v", "error", "-i", str(audio_path), "-f", "f32le", "-ac", "1", "-ar", "16000", "pipe:1"],
            capture_output=True,
            check=False,
        )
    except FileNotFoundError:
        return np.zeros(0, dtype=np.float32)
    if proc.returncode == 0 and proc.stdout:
        return np.frombuffer(proc.stdout, dtype=np.float32).copy()
    return np.zeros(0, dtype=np.float32)


# ── Mel 滤波器组 & DCT-II 矩阵缓存 ──────────────────────────────────────────────
_MEL_CACHE: dict[tuple[int, int, int], np.ndarray] = {}
_DCT_CACHE: dict[tuple[int, int], np.ndarray] = {}


def _hz_to_mel(hz: float) -> float:
    return 2595.0 * math.log10(1.0 + hz / 700.0)


def _mel_to_hz(mel: float) -> float:
    return 700.0 * (10.0 ** (mel / 2595.0) - 1.0)


def _get_mel_filterbank(sr: int = 16000, n_fft: int = 1024, n_mels: int = 26) -> np.ndarray:
    key = (sr, n_fft, n_mels)
    if key in _MEL_CACHE:
        return _MEL_CACHE[key]
    f_min, f_max = 50.0, 7600.0
    mels = np.linspace(_hz_to_mel(f_min), _hz_to_mel(f_max), n_mels + 2)
    hzs = np.array([_mel_to_hz(float(m)) for m in mels])
    bins = np.floor((n_fft + 1) * hzs / sr).astype(int)
    fb = np.zeros((n_mels, n_fft // 2 + 1), dtype=np.float64)
    for m in range(1, n_mels + 1):
        f_left, f_center, f_right = bins[m - 1], bins[m], bins[m + 1]
        if f_center > f_left:
            fb[m - 1, f_left:f_center] = (np.arange(f_left, f_center) - f_left) / (f_center - f_left)
        if f_right > f_center:
            fb[m - 1, f_center:f_right] = (f_right - np.arange(f_center, f_right)) / (f_right - f_center)
    _MEL_CACHE[key] = fb
    return fb


def _get_dct_matrix(n_mels: int = 26, n_mfcc: int = 20) -> np.ndarray:
    key = (n_mels, n_mfcc)
    if key in _DCT_CACHE:
        return _DCT_CACHE[key]
    n = np.arange(n_mels, dtype=np.float64)[None, :]
    k = np.arange(n_mfcc, dtype=np.float64)[:, None]
    dct = np.cos(math.pi * k * (n + 0.5) / n_mels) * math.sqrt(2.0 / n_mels)
    dct[0, :] *= 1.0 / math.sqrt(2.0)
    _DCT_CACHE[key] = dct
    return dct


def _yin_f0_frame(frame: np.ndarray, sr: int = 16000, f_min: float = 60.0, f_max: float = 340.0) -> tuple[float | None, float]:
    """FFT 加速精确 YIN (CMNDF) + 抛物线插值估计单帧 F0 (Hz) 与清晰度权重。"""
    n = len(frame)
    w = n // 2  # 512
    tau_min = max(2, int(sr / f_max))
    tau_max = min(w - 2, int(sr / f_min))
    if tau_max <= tau_min + 2:
        return None, 0.0

    x = frame.astype(np.float64, copy=False)
    x = x - np.mean(x)

    # FFT 互相关 r(tau) = sum_{j=0}^{w-1} x[j] * x[j + tau]
    n_fft = 1 << (n - 1).bit_length() * 1
    if n_fft < 2 * n:
        n_fft = 2 ** ((2 * n - 1).bit_length())
    x_first = x[:w]
    fft_x = np.fft.rfft(x, n=n_fft)
    fft_x0 = np.fft.rfft(x_first, n=n_fft)
    # 互相关：ifft(conj(fft_x0) * fft_x)[:w]
    acf = np.fft.irfft(np.conj(fft_x0) * fft_x, n=n_fft)[: tau_max + 2]

    sq = x * x
    csum = np.concatenate(([0.0], np.cumsum(sq)))
    energy_0 = csum[w]
    taus = np.arange(tau_max + 2)
    energy_tau = csum[w + taus] - csum[taus]
    d = np.maximum(0.0, energy_0 + energy_tau - 2.0 * acf)

    # 累积均值归一化差分函数 CMNDF
    cmndf = np.ones_like(d)
    running_sum = np.cumsum(d[1:])
    idx_1 = np.arange(1, len(d))
    denom = running_sum / idx_1
    valid_denom = denom > 1e-12
    cmndf[1:][valid_denom] = d[1:][valid_denom] / denom[valid_denom]

    sub = cmndf[tau_min : tau_max + 1]
    # 找第一个低于阈值 0.15 的局部极小值
    tau_idx = None
    thresh = 0.15
    below = np.where(sub < thresh)[0]
    if len(below) > 0:
        i = int(below[0])
        while i + 1 < len(sub) and sub[i + 1] < sub[i]:
            i += 1
        tau_idx = tau_min + i
    else:
        i = int(np.argmin(sub))
        if sub[i] < 0.35:
            tau_idx = tau_min + i

    if tau_idx is None:
        return None, 0.0

    # 抛物线插值精修 tau
    tau_f = float(tau_idx)
    if 1 <= tau_idx < len(cmndf) - 1:
        y0, y1, y2 = cmndf[tau_idx - 1], cmndf[tau_idx], cmndf[tau_idx + 1]
        den = 2.0 * (y0 - 2.0 * y1 + y2)
        if abs(den) > 1e-12:
            shift = (y0 - y2) / den
            if abs(shift) < 1.0:
                tau_f += shift

    f0 = sr / tau_f
    if not (f_min <= f0 <= f_max):
        return None, 0.0
    clarity = max(0.05, 1.0 - float(cmndf[tau_idx]))
    return f0, clarity


def _weighted_quantile(values: np.ndarray, weights: np.ndarray, quantiles: tuple[float, ...]) -> tuple[float, ...]:
    order = np.argsort(values)
    v = values[order]
    w = weights[order]
    cw = np.cumsum(w)
    cw = (cw - 0.5 * w) / max(cw[-1], 1e-12)
    return tuple(float(np.interp(q, cw, v)) for q in quantiles)


def extract_utterance_features(
    samples: np.ndarray,
    start_ms: int,
    end_ms: int,
    sr: int = 16000,
) -> dict[str, Any]:
    """提取单句声学特征：YIN log(F0) p20/p50/p75 + 20维 MFCC 均值 + 频谱包络比。"""
    dur_ms = end_ms - start_ms
    trim_ms = 35 if dur_ms > 360 else 0
    s0 = max(0, int((start_ms + trim_ms) * sr / 1000))
    s1 = min(len(samples), int((end_ms - trim_ms) * sr / 1000))
    seg = samples[s0:s1]

    frame_len = 1024
    hop_len = 160 if dur_ms < 600 else 256
    if len(seg) < frame_len:
        if len(seg) < 256:
            return {"valid": False, "dur_ms": dur_ms, "n_voiced": 0}
        seg = np.pad(seg, (0, frame_len - len(seg)))

    rms_all = float(np.sqrt(np.mean(seg ** 2) + 1e-12))
    if rms_all < 1e-4:
        return {"valid": False, "dur_ms": dur_ms, "n_voiced": 0}

    n_frames = 1 + (len(seg) - frame_len) // hop_len
    step = max(1, n_frames // 90)
    hamming = np.hamming(frame_len)
    mel_fb = _get_mel_filterbank(sr, frame_len, 26)
    dct_mat = _get_dct_matrix(26, 20)
    freqs = np.fft.rfftfreq(frame_len, d=1.0 / sr)
    low_mask = (freqs >= 80.0) & (freqs <= 300.0)
    mid_mask = (freqs > 300.0) & (freqs <= 3000.0)

    f0_list: list[float] = []
    clarity_list: list[float] = []
    mfcc_list: list[np.ndarray] = []
    env_ratios: list[float] = []

    for idx in range(0, n_frames, step):
        st = idx * hop_len
        fr = seg[st : st + frame_len]
        fr_rms = float(np.sqrt(np.mean(fr ** 2)))
        if fr_rms < max(rms_all * 0.25, 1e-3):
            continue

        # 预加重 + 窗函数计算 MFCC 与频谱包络比
        pre = np.empty_like(fr, dtype=np.float64)
        pre[0] = fr[0]
        pre[1:] = fr[1:] - 0.97 * fr[:-1]
        spec_pre = np.abs(np.fft.rfft(pre * hamming)) ** 2
        mel_e = np.log(np.maximum(mel_fb @ spec_pre, 1e-10))
        mfcc_list.append(dct_mat @ mel_e)

        spec_raw = np.abs(np.fft.rfft(fr.astype(np.float64) * hamming)) ** 2
        e_low = float(np.sum(spec_raw[low_mask])) + 1e-12
        e_mid = float(np.sum(spec_raw[mid_mask])) + 1e-12
        env_ratios.append(math.log(e_low / e_mid))

        f0, clarity = _yin_f0_frame(fr, sr=sr)
        if f0 is not None:
            f0_list.append(f0)
            clarity_list.append(clarity)

    if not mfcc_list:
        return {"valid": False, "dur_ms": dur_ms, "n_voiced": 0}

    mfcc_mean = np.mean(np.stack(mfcc_list, axis=0), axis=0)
    spec_env_ratio = float(np.mean(env_ratios)) if env_ratios else 0.0

    if len(f0_list) >= 2:
        log_f0s = np.log(np.array(f0_list, dtype=np.float64))
        weights = np.array(clarity_list, dtype=np.float64)
        p20, p50, p75 = _weighted_quantile(log_f0s, weights, (0.20, 0.50, 0.75))
        total_clarity = float(np.sum(weights))
    else:
        p20 = p50 = p75 = None
        total_clarity = 0.0

    return {
        "valid": True,
        "dur_ms": dur_ms,
        "n_voiced": len(f0_list),
        "clarity_sum": total_clarity,
        "log_f0_p20": p20,
        "log_f0_p50": p50,
        "log_f0_p75": p75,
        "f0_p50": math.exp(p50) if p50 is not None else None,
        "mfcc": mfcc_mean,
        "spec_env": spec_env_ratio,
    }


def _weighted_kmeanspp_2(X: np.ndarray, w: np.ndarray, n_init: int = 20, seed: int = 42) -> tuple[np.ndarray, np.ndarray]:
    """加权 2-Cluster K-Means++ (20 次初始化)。"""
    rng = np.random.default_rng(seed)
    n = len(X)
    best_inertia = float("inf")
    best_labels = np.zeros(n, dtype=int)
    best_centers = np.zeros((2, X.shape[1]), dtype=np.float64)

    w_prob = w / max(np.sum(w), 1e-12)
    for _ in range(n_init):
        i0 = int(rng.choice(n, p=w_prob))
        c0 = X[i0].copy()
        d2 = np.sum((X - c0) ** 2, axis=1) * w
        d2_sum = float(np.sum(d2))
        if d2_sum > 1e-12:
            i1 = int(rng.choice(n, p=d2 / d2_sum))
        else:
            i1 = (i0 + 1) % n
        centers = np.stack([c0, X[i1].copy()], axis=0)

        labels = np.zeros(n, dtype=int)
        for _it in range(25):
            dists = np.sum((X[:, None, :] - centers[None, :, :]) ** 2, axis=2)
            new_labels = np.argmin(dists, axis=1)
            if np.array_equal(new_labels, labels) and _it > 0:
                break
            labels = new_labels
            for k in (0, 1):
                mask = labels == k
                if np.any(mask):
                    wk = w[mask]
                    centers[k] = np.sum(X[mask] * wk[:, None], axis=0) / max(np.sum(wk), 1e-12)

        inertia = float(np.sum(w * np.sum((X - centers[labels]) ** 2, axis=1)))
        if inertia < best_inertia:
            best_inertia = inertia
            best_labels = labels
            best_centers = centers

    return best_labels, best_centers


def _diag_gmm_em_2(X: np.ndarray, w: np.ndarray, init_labels: np.ndarray, n_iter: int = 15) -> tuple[np.ndarray, np.ndarray, np.ndarray, np.ndarray]:
    """对角协方差 2-成分 GMM EM (15 轮)，返回 (posteriors[N,2], means[2,D], vars[2,D], weights[2])。"""
    n, d = X.shape
    means = np.zeros((2, d), dtype=np.float64)
    variances = np.ones((2, d), dtype=np.float64)
    pi = np.array([0.5, 0.5], dtype=np.float64)
    w_norm = w / max(np.mean(w), 1e-12)

    for k in (0, 1):
        mask = init_labels == k
        if np.sum(mask) >= 2:
            means[k] = np.average(X[mask], axis=0, weights=w_norm[mask])
            variances[k] = np.maximum(np.var(X[mask], axis=0), 1e-2)
            pi[k] = float(np.sum(w_norm[mask]) / np.sum(w_norm))
        else:
            means[k] = np.mean(X, axis=0) + (0.5 if k == 1 else -0.5)
            variances[k] = np.maximum(np.var(X, axis=0), 1e-2)

    resp = np.zeros((n, 2), dtype=np.float64)
    for _ in range(n_iter):
        # E-step
        log_prob = np.zeros((n, 2), dtype=np.float64)
        for k in (0, 1):
            var_k = np.maximum(variances[k], 1e-2)
            diff = X - means[k]
            log_det = float(np.sum(np.log(2.0 * math.pi * var_k)))
            quad = np.sum((diff * diff) / var_k, axis=1)
            log_prob[:, k] = math.log(max(pi[k], 1e-6)) - 0.5 * (log_det + quad)

        max_lp = np.max(log_prob, axis=1, keepdims=True)
        exp_lp = np.exp(log_prob - max_lp)
        resp = exp_lp / np.sum(exp_lp, axis=1, keepdims=True)

        # M-step
        for k in (0, 1):
            rk = resp[:, k] * w_norm
            nk = float(np.sum(rk))
            if nk < 1e-6:
                continue
            pi[k] = nk / float(np.sum(w_norm))
            means[k] = np.sum(X * rk[:, None], axis=0) / nk
            diff = X - means[k]
            variances[k] = np.maximum(np.sum((diff * diff) * rk[:, None], axis=0) / nk, 1e-2)

    return resp, means, variances, pi


def classify_conversation(feats: list[dict[str, Any]]) -> dict[str, Any]:
    """对单篇对话内的句子做声学聚类 (K-Means++ + Diagonal GMM EM) 与极性判定。"""
    n = len(feats)
    if n == 0:
        return {"labels": [], "posteriors": [], "delta_f0": 0.0, "m_f0": None, "w_f0": None}

    voiced_idx = [i for i, f in enumerate(feats) if f.get("valid") and f.get("log_f0_p50") is not None]
    if len(voiced_idx) < 2:
        # 极少浊音帧：退回绝对 F0 165Hz 阈值
        labels: list[str | None] = []
        posts: list[float] = []
        for f in feats:
            f0 = f.get("f0_p50")
            if f0 is None:
                labels.append(None)
                posts.append(0.5)
            else:
                labels.append("M" if f0 < 165.0 else "W")
                posts.append(0.75)
        return {"labels": labels, "posteriors": posts, "delta_f0": 0.0, "m_f0": None, "w_f0": None}

    # 构建声学聚类特征：[log_f0_p50, log_f0_p20, log_f0_p75, spec_env, mfcc[1:5]]
    raw_vecs = []
    weights = []
    for i in voiced_idx:
        f = feats[i]
        v = np.concatenate([
            np.array([f["log_f0_p50"], f["log_f0_p20"], f["log_f0_p75"], f["spec_env"]], dtype=np.float64),
            f["mfcc"][1:5],
        ])
        raw_vecs.append(v)
        weights.append(max(0.5, float(f.get("clarity_sum", 1.0))))

    X_raw = np.stack(raw_vecs, axis=0)
    w_arr = np.array(weights, dtype=np.float64)
    mu = np.mean(X_raw, axis=0)
    sd = np.maximum(np.std(X_raw, axis=0), 1e-4)
    X_std = (X_raw - mu) / sd
    # 赋予 log_f0 组更高权重，频谱包络与低阶 MFCC 辅助区分
    feat_weights = np.array([2.4, 1.4, 1.4, 0.9, 0.45, 0.45, 0.45, 0.45], dtype=np.float64)
    X_weighted = X_std * feat_weights[None, :]

    init_lbl, _ = _weighted_kmeanspp_2(X_weighted, w_arr, n_init=20)
    resp, _means, _vars, _pi = _diag_gmm_em_2(X_weighted, w_arr, init_lbl, n_iter=15)

    # 簇级加权中位 F0 判定极性：低者=M，高者=W
    c0_mask = resp[:, 0] >= 0.5
    c1_mask = ~c0_mask

    def cluster_med_f0(mask: np.ndarray) -> float:
        idxs = np.where(mask)[0]
        if len(idxs) == 0:
            return 165.0
        f0s = np.array([feats[voiced_idx[j]]["log_f0_p50"] for j in idxs])
        ws = w_arr[idxs]
        return math.exp(_weighted_quantile(f0s, ws, (0.5,))[0])

    f0_c0 = cluster_med_f0(c0_mask)
    f0_c1 = cluster_med_f0(c1_mask)
    if f0_c0 <= f0_c1:
        cluster_to_spk = {0: "M", 1: "W"}
        m_f0, w_f0 = f0_c0, f0_c1
    else:
        cluster_to_spk = {0: "W", 1: "M"}
        m_f0, w_f0 = f0_c1, f0_c0
    delta_f0 = w_f0 - m_f0

    labels = [None] * n
    posts = [0.5] * n
    for pos, orig_idx in enumerate(voiced_idx):
        c = 0 if resp[pos, 0] >= resp[pos, 1] else 1
        labels[orig_idx] = cluster_to_spk[c]
        posts[orig_idx] = float(max(resp[pos, 0], resp[pos, 1]))

    # 为无 YIN 帧短句建立 20 维 MFCC 对角高斯模型
    m_mfccs = [feats[i]["mfcc"] for i in range(n) if labels[i] == "M" and feats[i].get("valid")]
    w_mfccs = [feats[i]["mfcc"] for i in range(n) if labels[i] == "W" and feats[i].get("valid")]
    if m_mfccs and w_mfccs:
        m_stack = np.stack(m_mfccs, axis=0)
        w_stack = np.stack(w_mfccs, axis=0)
        m_mu = np.mean(m_stack, axis=0)
        w_mu = np.mean(w_stack, axis=0)
        shared_var = np.maximum(np.var(np.concatenate([m_stack, w_stack], axis=0), axis=0), 1e-2)
        m_var = np.maximum(np.var(m_stack, axis=0), 1e-2) if len(m_mfccs) >= 3 else shared_var
        w_var = np.maximum(np.var(w_stack, axis=0), 1e-2) if len(w_mfccs) >= 3 else shared_var

        for i, f in enumerate(feats):
            if labels[i] is not None or not f.get("valid"):
                continue
            x = f["mfcc"]
            ll_m = -0.5 * float(np.sum(np.log(2.0 * math.pi * m_var) + ((x - m_mu) ** 2) / m_var))
            ll_w = -0.5 * float(np.sum(np.log(2.0 * math.pi * w_var) + ((x - w_mu) ** 2) / w_var))
            mx = max(ll_m, ll_w)
            pm = math.exp(ll_m - mx)
            pw = math.exp(ll_w - mx)
            p_post = max(pm, pw) / (pm + pw)
            labels[i] = "M" if ll_m >= ll_w else "W"
            posts[i] = p_post

    return {
        "labels": labels,
        "posteriors": posts,
        "delta_f0": delta_f0,
        "m_f0": m_f0,
        "w_f0": w_f0,
    }


def _norm_words(text: str) -> list[str]:
    clean = PREFIX_RE.sub(r"\1", text).lower()
    return re.findall(r"[a-z0-9]+(?:'[a-z]+)?", clean)


def _jaccard_words(w1: list[str], w2: list[str]) -> float:
    if not w1 or not w2:
        return 0.0
    s1, s2 = set(w1), set(w2)
    inter = len(s1 & s2)
    union = len(s1 | s2)
    return inter / union if union else 0.0


def parse_official_transcript_turns(txt_path: Path) -> list[tuple[str, str, bool]]:
    """解析官方 *_transcript.txt 中的 M/W 话轮，返回 [(speaker, text, is_merged_multi), ...]。"""
    turns: list[tuple[str, str, bool]] = []
    for raw_line in txt_path.read_text(encoding="utf-8", errors="ignore").splitlines():
        line = raw_line.strip()
        if not line:
            continue
        matches = list(SPEAKER_TAG_RE.finditer(line))
        if not matches:
            continue
        is_multi = len(matches) >= 2
        if is_multi:
            # 双人粘连行：标记 is_multi=True，记录首段供识别但不强行覆盖单句真值
            tag = matches[0].group(1).upper()
            spk = "M" if tag.startswith("M") else "W"
            turns.append((spk, line, True))
        else:
            m = matches[0]
            tag = m.group(1).upper()
            spk = "M" if tag.startswith("M") else "W"
            content = line[m.end() :].strip()
            if content:
                turns.append((spk, content, False))
    return turns


def match_official_truth(
    conv_texts: list[str],
    official_turns: list[tuple[str, str, bool]],
) -> tuple[list[str | None], float]:
    """将官方单人话轮精准匹配到对话句子列表，返回 (truth_labels, coverage)。"""
    if not conv_texts or not official_turns:
        return [None] * len(conv_texts), 0.0

    single_turns = [(spk, _norm_words(txt), txt) for spk, txt, multi in official_turns if not multi]
    multi_turns = [(_norm_words(txt), txt) for _spk, txt, multi in official_turns if multi]
    if not single_turns:
        return [None] * len(conv_texts), 0.0

    truths: list[str | None] = [None] * len(conv_texts)
    matched = 0
    for idx, t in enumerate(conv_texts):
        tw = _norm_words(t)
        if not tw:
            continue
        tw_str = " ".join(tw)
        # 检查是否落在双人粘连行中（若是则跳过赋予真值）
        in_multi = any(
            _jaccard_words(tw, mw) >= 0.45 or (len(tw) >= 3 and tw_str in " ".join(mw))
            for mw, _ in multi_turns
        )
        if in_multi:
            continue

        best_score = 0.0
        best_spk: str | None = None
        for spk, ow, _otxt in single_turns:
            if not ow:
                continue
            ow_str = " ".join(ow)
            if len(tw) >= 2 and (tw_str == ow_str or (len(tw) >= 3 and tw_str in ow_str)):
                score = 0.96
            elif len(ow) >= 2 and ow_str in tw_str:
                score = 0.90
            elif len(tw) == 2 and tw_str in ow_str and len(ow) <= 8:
                score = 0.85
            else:
                score = _jaccard_words(tw, ow)
            if score > best_score:
                best_score = score
                best_spk = spk

        if best_score >= 0.55 and best_spk is not None:
            truths[idx] = best_spk
            matched += 1

    cov = matched / len(conv_texts)
    return truths, cov


def extract_explanation_loc_truth(
    conn: sqlite3.Connection,
    paper_id: int,
    level: str,
    conv_texts: list[str],
) -> list[str | None]:
    """从 questions.explanation 【定位】提取 M:/W: 真值用于交叉验证。"""
    sec = "B" if level.upper() == "CET4" else "A"
    rows = conn.execute(
        "SELECT explanation FROM questions WHERE paper_id = ? AND section = ? AND explanation LIKE '%【定位】%'",
        (paper_id, sec),
    ).fetchall()
    loc_turns: list[tuple[str, list[str]]] = []
    for (exp,) in rows:
        loc = exp.split("【定位】", 1)[1].split("【", 1)[0]
        for m in re.finditer(r"(?:^|[\s\n])(M|W|Man|Woman)\s*[:：]\s*([^\n]+)", loc, re.I):
            spk = "M" if m.group(1).upper().startswith("M") else "W"
            words = _norm_words(m.group(2))
            if len(words) >= 3:
                loc_turns.append((spk, words))
    if not loc_turns:
        return [None] * len(conv_texts)

    out: list[str | None] = [None] * len(conv_texts)
    for idx, t in enumerate(conv_texts):
        tw = _norm_words(t)
        if len(tw) < 3:
            continue
        tw_str = " ".join(tw)
        best_s = 0.0
        best_spk: str | None = None
        for spk, lw in loc_turns:
            lw_str = " ".join(lw)
            s = 0.95 if tw_str in lw_str or lw_str in tw_str else _jaccard_words(tw, lw)
            if s > best_s:
                best_s = s
                best_spk = spk
        if best_s >= 0.60:
            out[idx] = best_spk
    return out


def is_dialogue_section(level: str, section: str) -> bool:
    if level.upper() == "CET4":
        return section == "B"
    return section == "A"


def segment_dialogue_conversations(
    rows: list[tuple[int, int, str, str | None, str, int, int]],
    level: str,
) -> tuple[list[int], list[list[int]]]:
    """解析长对话 Section，返回 (需置 NULL 的非对话行 ID 列表, 按单篇对话切分后的行索引列表)。"""
    null_ids: list[int] = []
    conversations: list[list[int]] = []
    current_conv: list[int] = []

    # 预扫描是否存在显式 Conversation 1 标头（存在时，Conversation 1 之前全为考场指令）
    dlg_indices = [i for i, r in enumerate(rows) if is_dialogue_section(level, r[2])]
    first_conv1_header_idx = None
    for i in dlg_indices:
        clean = PREFIX_RE.sub(r"\1", rows[i][4]).strip()
        if re.match(r"^\s*(?:Now\s+)?Conversation\s+(?:One|1|when)\b", clean, re.IGNORECASE):
            first_conv1_header_idx = i
            break

    in_directions = False
    in_questions_block = False
    q_block_end_no: int | None = None
    last_q_no: int | None = None
    saw_stem_after_last_q = False
    prev_any_end_ms: int | None = None
    prev_any_dur_ms: int = 0
    prev_body_end_ms: int | None = None

    for i, (row_id, _seq, section, _spk, text_en, start_ms, end_ms) in enumerate(rows):
        if not is_dialogue_section(level, section):
            null_ids.append(row_id)
            continue

        if first_conv1_header_idx is not None and i < first_conv1_header_idx:
            null_ids.append(row_id)
            prev_any_end_ms = end_ms
            prev_any_dur_ms = max(0, end_ms - start_ms)
            continue

        clean = PREFIX_RE.sub(r"\1", text_en).strip()
        gap_from_prev = (start_ms - prev_any_end_ms) if prev_any_end_ms is not None else 0
        was_long_merged_q = prev_any_dur_ms >= 20000
        prev_any_end_ms = end_ms
        prev_any_dur_ms = max(0, end_ms - start_ms)

        # 1. 检测 Directions 开始
        if re.search(r"\bDirections\b", clean, re.IGNORECASE):
            in_directions = True
            in_questions_block = False
            null_ids.append(row_id)
            continue

        # 2. 检测 Conversation N 标头
        if CONV_HEADER_RE.match(clean) or CONV_START_RE.match(clean):
            in_directions = False
            in_questions_block = False
            q_block_end_no = None
            last_q_no = None
            saw_stem_after_last_q = False
            if current_conv:
                conversations.append(current_conv)
                current_conv = []
                prev_body_end_ms = None
            null_ids.append(row_id)
            continue

        # 3. 检测 Questions X to Y 标头
        m_qr = QUESTIONS_RANGE_RE.match(clean)
        if m_qr:
            in_directions = False
            in_questions_block = True
            q_block_end_no = _parse_num_token(m_qr.group(2))
            last_q_no = None
            saw_stem_after_last_q = False
            if current_conv:
                conversations.append(current_conv)
                current_conv = []
                prev_body_end_ms = None
            null_ids.append(row_id)
            continue

        # 4. 检测 Question N 标头（支持一行粘连多个 Question，如 "question three ... question four ..."）
        m_qn = QUESTION_NO_RE.match(clean)
        if m_qn:
            in_directions = False
            in_questions_block = True
            all_q_nos = [
                _parse_num_token(tok)
                for tok in re.findall(rf"\bQuestion\s+({_NUM_PAT})\b", clean, re.IGNORECASE)
            ]
            valid_q_nos = [q for q in all_q_nos if q is not None]
            if valid_q_nos:
                last_q_no = max(valid_q_nos)
            saw_stem_after_last_q = False
            if len(clean[m_qn.end() :].strip(" ,.:;?")) >= 10:
                saw_stem_after_last_q = True
            if current_conv:
                conversations.append(current_conv)
                current_conv = []
                prev_body_end_ms = None
            null_ids.append(row_id)
            continue

        # 5. 仍在 Directions 续句中
        if in_directions:
            if INSTRUCTION_RE.match(clean) or INSTRUCTION_CONT_RE.search(clean) or len(clean) <= 18:
                null_ids.append(row_id)
                continue
            else:
                in_directions = False

        # 6. 仍在读题区中（Questions X to Y 之后、下一篇 Conversation 之前）
        if in_questions_block:
            is_last_q_done = (
                q_block_end_no is not None
                and last_q_no is not None
                and last_q_no >= q_block_end_no
                and saw_stem_after_last_q
                and not EXAM_QUESTION_STEM_RE.match(clean)
                and not INSTRUCTION_RE.match(clean)
            )
            is_long_gap_non_q = (
                prev_body_end_ms is None
                and (gap_from_prev >= 12000 or was_long_merged_q)
                and saw_stem_after_last_q
                and not EXAM_QUESTION_STEM_RE.match(clean)
                and not INSTRUCTION_RE.match(clean)
                and not clean.endswith("?")
            )
            if is_last_q_done or is_long_gap_non_q:
                in_questions_block = False
                q_block_end_no = None
                last_q_no = None
                saw_stem_after_last_q = False
            else:
                if last_q_no is not None and not INSTRUCTION_RE.match(clean):
                    saw_stem_after_last_q = True
                null_ids.append(row_id)
                continue

        # 7. 兜底指令句检查
        if INSTRUCTION_RE.match(clean) or INSTRUCTION_CONT_RE.search(clean):
            null_ids.append(row_id)
            continue

        if end_ms <= start_ms:
            null_ids.append(row_id)
            continue

        # 8. 无标头老卷（如 2016-2020）：利用 >= 25000ms 时间间隔切分 Conversation 1 / Conversation 2
        if prev_body_end_ms is not None and (start_ms - prev_body_end_ms) >= 25000:
            if current_conv:
                conversations.append(current_conv)
                current_conv = []

        current_conv.append(i)
        prev_body_end_ms = end_ms

    if current_conv:
        conversations.append(current_conv)

    # 8. 清理 <= 4 句的残余碎片（如孤立题干/断句残片），全部置 NULL
    clean_convs: list[list[int]] = []
    for conv in conversations:
        if len(conv) <= 4:
            for idx in conv:
                null_ids.append(rows[idx][0])
        else:
            clean_convs.append(conv)

    return null_ids, clean_convs


def smooth_short_low_conf(
    labels: list[str | None],
    posts: list[float],
    feats: list[dict[str, Any]],
    texts: list[str],
    locked: list[bool],
) -> list[str | None]:
    """对极短低置信度句及 Q/A 自问自答进行切换平滑与同极性约束修正。"""
    out = list(labels)
    for i in range(1, len(out)):
        if locked[i] or out[i] is None or out[i - 1] is None:
            continue
        f = feats[i]
        prev_clean = PREFIX_RE.sub(r"\1", texts[i - 1]).strip()
        curr_clean = PREFIX_RE.sub(r"\1", texts[i]).strip()
        is_short_low = (f.get("n_voiced", 0) < 6 or f.get("dur_ms", 0) < 450) and posts[i] < 0.72
        is_qa_same = (
            prev_clean.endswith("?")
            and not curr_clean.endswith("?")
            and out[i] == out[i - 1]
            and posts[i] < 0.90
            and (
                SHORT_REPLY_RE.match(curr_clean)
                or len(curr_clean.split()) <= 6
                or f.get("dur_ms", 0) < 1200
                or posts[i] < 0.88
            )
        )
        if (is_short_low and prev_clean.endswith("?") and SHORT_REPLY_RE.match(curr_clean)) or is_qa_same:
            expected = "W" if out[i - 1] == "M" else "M"
            out[i] = expected
    return out


def sync_aligned_json(
    level: str,
    year: int,
    month: int,
    set_no: int,
    seq_updates: dict[int, tuple[str | None, str]],
) -> bool:
    """将 DB 中的 speaker 与清洗后的 textEn 同步写回 assets/processed/**/*.aligned.json。"""
    p = resolve_aligned_json_path(level, year, month, set_no)
    if p is None:
        return False
    data = json.loads(p.read_text(encoding="utf-8"))
    sentences = data.get("sentences")
    if not isinstance(sentences, list):
        return False
    changed = False
    for s in sentences:
        seq = s.get("seq")
        if seq in seq_updates:
            new_spk, new_text = seq_updates[seq]
            if s.get("speaker") != new_spk:
                s["speaker"] = new_spk
                changed = True
            if new_text and s.get("textEn") != new_text:
                s["textEn"] = new_text
                changed = True
    if changed:
        p.write_text(json.dumps(data, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    return changed


def process_paper(
    conn: sqlite3.Connection,
    paper_id: int,
    level: str,
    year: int,
    month: int,
    set_no: int,
    rel_path: str,
    dry_run: bool,
    force: bool,
    sync_aligned: bool,
) -> dict[str, Any]:
    rows = conn.execute(
        "SELECT id, seq, section, speaker, text_en, start_ms, end_ms "
        "FROM transcripts WHERE paper_id = ? ORDER BY seq",
        (paper_id,),
    ).fetchall()
    if not rows:
        return {"tagged": 0, "candidates": 0, "warnings": [], "eval_hits": 0, "eval_total": 0}

    if not force and any(r[3] in ("M", "W") for r in rows):
        return {"tagged": 0, "candidates": 0, "warnings": [], "eval_hits": 0, "eval_total": 0}

    audio_path = resolve_audio_path(level, rel_path)
    if audio_path is None:
        return {"tagged": 0, "candidates": 0, "warnings": [f"找不到音频 {level}/{rel_path}"], "eval_hits": 0, "eval_total": 0}

    null_ids, conversations = segment_dialogue_conversations(rows, level)
    max_end = max((rows[i][6] for conv in conversations for i in conv), default=0)
    samples = decode_mono_16k(audio_path, max_end_ms=max_end if max_end > 0 else None)
    sr = 16000

    txt_path = resolve_transcript_txt_path(level, year, month, set_no)
    official_turns = parse_official_transcript_turns(txt_path) if txt_path else []

    final_updates: dict[int, tuple[str | None, str]] = {}
    seq_updates: dict[int, tuple[str | None, str]] = {}
    for rid in null_ids:
        row = next(r for r in rows if r[0] == rid)
        clean_txt = PREFIX_RE.sub(r"\1", row[4]).strip()
        final_updates[rid] = (None, clean_txt)
        seq_updates[row[1]] = (None, clean_txt)

    warnings: list[str] = []
    tagged = 0
    candidates = 0
    eval_hits = 0
    eval_total = 0

    for conv_idx, conv_row_indices in enumerate(conversations, start=1):
        candidates += len(conv_row_indices)
        feats = [
            extract_utterance_features(samples, rows[i][5], rows[i][6], sr=sr)
            for i in conv_row_indices
        ]
        res = classify_conversation(feats)
        labels: list[str | None] = res["labels"]
        posts: list[float] = res["posteriors"]
        delta_f0: float = res["delta_f0"]
        conv_texts = [rows[i][4] for i in conv_row_indices]

        if delta_f0 < 15.0 and res["m_f0"] is not None:
            warnings.append(f"{level}:{year}-{month:02d}-s{set_no} Conv{conv_idx} delta_f0={delta_f0:.1f}Hz (<15Hz)")

        # 加载官方真值与 【定位】交叉验证
        official_truth, cov = match_official_truth(conv_texts, official_turns)
        loc_truth = extract_explanation_loc_truth(conn, paper_id, level, conv_texts)

        # 1) 只要有 >=2 条官方真值匹配，先用官方真值核验声学极性（解决 cov<0.65 极性反转）
        off_pairs = [(a, b) for a, b in zip(labels, official_truth) if a and b]
        if len(off_pairs) >= 2:
            same = sum(1 for a, b in off_pairs if a == b)
            opp = sum(1 for a, b in off_pairs if a != b)
            if opp > same:
                warnings.append(f"{level}:{year}-{month:02d}-s{set_no} Conv{conv_idx} 声学簇极性与官方真值相反 (same={same}, opp={opp})，已按官方修正")
                labels = [("W" if x == "M" else ("M" if x == "W" else None)) for x in labels]
        else:
            # 2) 无官方真值覆盖时，用【定位】M:/W: 锚点核验极性
            loc_pairs = [(a, b) for a, b in zip(labels, loc_truth) if a and b]
            if len(loc_pairs) >= 2:
                loc_same = sum(1 for a, b in loc_pairs if a == b)
                loc_opp = sum(1 for a, b in loc_pairs if a != b)
                if loc_opp > loc_same:
                    warnings.append(f"{level}:{year}-{month:02d}-s{set_no} Conv{conv_idx} 声学簇极性与【定位】相反 (same={loc_same}, opp={loc_opp})，已按【定位】修正")
                    labels = [("W" if x == "M" else ("M" if x == "W" else None)) for x in labels]

        # 交叉验证计数（在真值覆写之前核对声学聚类+极性修正后的真实一致率）
        for pred, ot, lt in zip(labels, official_truth, loc_truth):
            ref = ot or lt
            if pred is not None and ref is not None:
                eval_total += 1
                if pred == ref:
                    eval_hits += 1

        # 3) 逐句锚点覆写：优先官方真值，其次【定位】真值（若无官方真值冲突）
        locked = [False] * len(labels)
        for j, ot in enumerate(official_truth):
            if ot is not None:
                labels[j] = ot
                locked[j] = True
        for j, lt in enumerate(loc_truth):
            if not locked[j] and lt is not None:
                labels[j] = lt
                locked[j] = True

        labels = smooth_short_low_conf(labels, posts, feats, conv_texts, locked)

        for j, row_idx in enumerate(conv_row_indices):
            rid, seq, _sec, _spk, text_en, _s, _e = rows[row_idx]
            clean_txt = PREFIX_RE.sub(r"\1", text_en).strip()
            lbl = labels[j]
            if lbl is not None:
                tagged += 1
            final_updates[rid] = (lbl, clean_txt)
            seq_updates[seq] = (lbl, clean_txt)

    if not dry_run and final_updates:
        with conn:
            conn.executemany(
                "UPDATE transcripts SET speaker = ?, text_en = ? WHERE id = ?",
                [(spk, txt, rid) for rid, (spk, txt) in final_updates.items()],
            )
        if sync_aligned:
            sync_aligned_json(level, year, month, set_no, seq_updates)

    return {
        "tagged": tagged,
        "candidates": candidates,
        "warnings": warnings,
        "eval_hits": eval_hits,
        "eval_total": eval_total,
    }


def run_benchmark(conn: sqlite3.Connection) -> None:
    """用 44 套官方 *_transcript.txt 卷 + 2021-12-set1 真值盲测纯声学（不含官方覆盖）准确率。"""
    papers = conn.execute(
        "SELECT p.id, p.level, p.year, p.month, p.set_no, "
        "       (SELECT a.file_path FROM audio_assets a WHERE a.paper_id = p.id ORDER BY a.id LIMIT 1) "
        "FROM papers p ORDER BY p.level, p.year, p.month, p.set_no"
    ).fetchall()
    total_hits = 0
    total_eval = 0
    tested_papers = 0

    for pid, level, year, month, set_no, rel_path in papers:
        txt_path = resolve_transcript_txt_path(level, year, month, set_no)
        if not txt_path or not rel_path:
            continue
        audio_path = resolve_audio_path(level, rel_path)
        if not audio_path:
            continue
        rows = conn.execute(
            "SELECT id, seq, section, speaker, text_en, start_ms, end_ms "
            "FROM transcripts WHERE paper_id = ? ORDER BY seq",
            (pid,),
        ).fetchall()
        _null_ids, conversations = segment_dialogue_conversations(rows, level)
        max_end = max((rows[i][6] for conv in conversations for i in conv), default=0)
        samples = decode_mono_16k(audio_path, max_end_ms=max_end if max_end > 0 else None)
        official_turns = parse_official_transcript_turns(txt_path)

        p_hits = 0
        p_eval = 0
        for conv_indices in conversations:
            feats = [extract_utterance_features(samples, rows[i][5], rows[i][6], sr=16000) for i in conv_indices]
            res = classify_conversation(feats)
            conv_texts = [rows[i][4] for i in conv_indices]
            labels = smooth_short_low_conf(res["labels"], res["posteriors"], feats, conv_texts, [False] * len(feats))
            truth, cov = match_official_truth(conv_texts, official_turns)
            if cov < 0.3:
                continue
            for pred, gt in zip(labels, truth):
                if pred and gt:
                    p_eval += 1
                    if pred == gt:
                        p_hits += 1
        if p_eval > 0:
            tested_papers += 1
            total_hits += p_hits
            total_eval += p_eval
            print(f"  {level} {year}-{month:02d}-s{set_no}: {p_hits}/{p_eval} ({p_hits/p_eval*100:.1f}%)", flush=True)

    acc = (total_hits / total_eval * 100.0) if total_eval else 0.0
    print(f"\n纯声学盲测汇总 ({tested_papers} 套官方真值卷): {total_hits}/{total_eval} ({acc:.2f}%)")


def main() -> int:
    parser = argparse.ArgumentParser(description="纯本地声学特征 (YIN F0 + MFCC + GMM-EM) 男女声标定")
    parser.add_argument("--db", default=str(default_db_path()))
    parser.add_argument("--only", help="仅处理指定卷，如 2025-12-set1")
    parser.add_argument("--level", help="配合 --only 过滤级别 cet4 / cet6")
    parser.add_argument("--force", action="store_true", help="覆盖已有 M/W 标签")
    parser.add_argument("--dry-run", action="store_true")
    parser.add_argument("--sync-aligned", action="store_true", help="同步更新 assets/processed/**/*.aligned.json")
    parser.add_argument("--benchmark", action="store_true", help="跑官方真值纯声学盲测后退出")
    args = parser.parse_args()

    conn = sqlite3.connect(args.db)
    if args.benchmark:
        run_benchmark(conn)
        conn.close()
        return 0

    papers = conn.execute(
        "SELECT p.id, p.level, p.year, p.month, p.set_no, "
        "       (SELECT a.file_path FROM audio_assets a WHERE a.paper_id = p.id ORDER BY a.id LIMIT 1) "
        "FROM papers p ORDER BY p.level, p.year, p.month, p.set_no"
    ).fetchall()

    total_papers = 0
    total_tagged = 0
    total_hits = 0
    total_eval = 0
    all_warnings: list[str] = []

    for pid, level, year, month, set_no, rel_path in papers:
        key = f"{year}-{month:02d}-set{set_no}"
        if args.only and key != args.only:
            continue
        if args.level and level.upper() != args.level.upper():
            continue
        if not rel_path:
            continue
        res = process_paper(
            conn, pid, level, year, month, set_no, rel_path,
            args.dry_run, args.force, args.sync_aligned,
        )
        all_warnings.extend(res["warnings"])
        total_hits += res["eval_hits"]
        total_eval += res["eval_total"]
        if res["tagged"] > 0:
            total_papers += 1
            total_tagged += res["tagged"]
            print(f"✓ {level}:{key}  标定 {res['tagged']}/{res['candidates']} 句 (M/W)")
        else:
            print(f"– {level}:{key}  跳过（已有标签或无待标定句）")

    acc_str = f"{total_hits}/{total_eval} ({total_hits / total_eval * 100:.2f}%)" if total_eval else "N/A"
    print(f"\n完成：共更新 {total_papers} 套试卷，标定 {total_tagged} 句男声/女声，交叉验证命中 {acc_str}。")
    if all_warnings:
        print(f"\n告警 ({len(all_warnings)} 条):")
        for w in all_warnings:
            print(f"  [WARN] {w}")
    conn.close()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
