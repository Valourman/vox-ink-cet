#!/usr/bin/env python3
"""
声墨四六级 · Vox & Ink v0.5.0（60s / 1440 frames @ 24fps）
全套宣传片音频资产生产与母带引擎

交付物（写入 promo-video/assets/audio/）：
1. 专业中文旁白（edge-tts zh-CN-YunyangNeural + 广播级母带链）：
   - vo_seg1.mp3 .. vo_seg5.mp3（5 段独立成片旁白，48kHz stereo）
   - vo_full.mp3（精确 60.000s 完整旁白总轨，按五大幕时间窗对齐）
2. 原创 Minimal Felt Piano + Warm Analog Ambient 配乐（48kHz stereo, 60.000s）：
   - bgm_minimal_piano.mp3（含旁白包络平滑侧链闪避 -4.5 dB 的成片母带版）
   - bgm_minimal_piano_raw.mp3（无闪避纯配乐参考版）
   - 57.200s–60.000s 严格数字静默（RMS < -70 dBFS）
3. 真实物理拟音与氛围纹理（sfx/*.mp3，10 条统一 48kHz stereo）：
   - 9 条 Mixkit 真实物理拟音复用重采样 + 1 条原创「琥珀声波脉冲纹理音」amber-wave-pulse.mp3
4. 时间轴对齐清单：
   - audio_manifest.json（含 24fps 起止帧、单句拆分字幕时间戳、SFX 攻击峰偏移、响度与静默检验）
"""

from __future__ import annotations

import asyncio
import json
import math
import os
import subprocess
import tempfile
import wave
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import aiohttp
import aiohttp.connector
import aiohttp.resolver
import edge_tts
import numpy as np
from scipy import signal

# Windows TUN / 代理环境下禁用 c-ares (aiodns)，使用系统线程 DNS 解析器
aiohttp.resolver.DefaultResolver = aiohttp.resolver.ThreadedResolver
aiohttp.connector.DefaultResolver = aiohttp.resolver.ThreadedResolver

SR = 48000
FPS = 24
TOTAL_SEC = 60.0
TOTAL_FRAMES = int(round(TOTAL_SEC * FPS))  # 1440
TOTAL_SAMPLES = int(round(TOTAL_SEC * SR))  # 2,880,000
SILENCE_START_SEC = 57.200
SILENCE_START_SAMPLE = int(round(SILENCE_START_SEC * SR))

ROOT_DIR = Path(__file__).resolve().parent.parent
SRC_SFX_DIR = ROOT_DIR / "public" / "audio" / "sfx"
OUT_DIR = ROOT_DIR / "assets" / "audio"
OUT_SFX_DIR = OUT_DIR / "sfx"
MANIFEST_PATH = OUT_DIR / "audio_manifest.json"

VOICE_NAME = "zh-CN-YunyangNeural"
VOICE_PITCH = "-2Hz"

COPIED_SFX_FILES = [
    "paper-page-turn.mp3",
    "paper-slide.mp3",
    "switch-light.mp3",
    "pen-write-paper.mp3",
    "marker-pen-line.mp3",
    "shimmer-sparkle-sweep.mp3",
    "swoosh-slow.mp3",
    "air-woosh-quick.mp3",
    "camera-lens-shutter.mp3",
]


@dataclass
class SegmentSpec:
    seg_id: str
    act: int
    act_window_sec: tuple[float, float]
    target_start_sec: float
    max_end_sec: float
    rate: str
    text: str
    # 每条字幕由 (display_text, first_word_substring, last_word_substring) 匹配边界
    clauses: list[str]
    # 仅在需要微收超长标点空白时启用：(前词, 后词, 保留停顿秒数)
    tighten_gap: tuple[str, str, float] | None = None


VO_SEGMENTS: list[SegmentSpec] = [
    SegmentSpec(
        seg_id="seg1",
        act=1,
        act_window_sec=(0.0, 8.0),
        target_start_sec=1.05,
        max_end_sec=5.80,
        rate="-2%",
        text="备考四六级，不必充满噪音。把专注，还给纸墨与声音。",
        clauses=[
            "备考四六级，不必充满噪音。",
            "把专注，还给纸墨与声音。",
        ],
        # 将微软 TTS 句号默认 0.59s 空白自然收紧为 0.25s 舒适呼吸，使语速保持沉静 -2% 且精准 1.05s..5.78s
        tighten_gap=("噪音", "把", 0.25),
    ),
    SegmentSpec(
        seg_id="seg2",
        act=2,
        act_window_sec=(8.0, 20.0),
        target_start_sec=9.20,
        max_end_sec=18.80,
        rate="-2%",
        text="进入精听暗场，光线自然沉静。八十六套历年真题，声波与双语原文逐句联动，支持单句循环与跟读对比。",
        clauses=[
            "进入精听暗场，光线自然沉静。",
            "八十六套历年真题，声波与双语原文逐句联动，",
            "支持单句循环与跟读对比。",
        ],
    ),
    SegmentSpec(
        seg_id="seg3",
        act=3,
        act_window_sec=(20.0, 32.0),
        target_start_sec=21.00,
        max_end_sec=30.80,
        rate="-5%",
        text="回到纸墨之间。一百四十七套真题双栏精读，六万四千词条离线瞬查，四色批注沉淀每一次思考。",
        clauses=[
            "回到纸墨之间。",
            "一百四十七套真题双栏精读，",
            "六万四千词条离线瞬查，",
            "四色批注沉淀每一次思考。",
        ],
    ),
    SegmentSpec(
        seg_id="seg4",
        act=4,
        act_window_sec=(32.0, 46.0),
        target_start_sec=32.80,
        max_end_sec=45.00,
        rate="+5%",
        text="从一百五十八套写译与手写批改，到八千余条考纲词书记忆；从七百一十分全真模考，到四维能力诊断与考期计划，构成完整的四六级学习闭环。",
        clauses=[
            "从一百五十八套写译与手写批改，",
            "到八千余条考纲词书记忆；",
            "从七百一十分全真模考，",
            "到四维能力诊断与考期计划，",
            "构成完整的四六级学习闭环。",
        ],
    ),
    SegmentSpec(
        seg_id="seg5",
        act=5,
        act_window_sec=(46.0, 60.0),
        target_start_sec=47.20,
        max_end_sec=53.00,
        rate="-6%",
        text="听清每一句，写好每一笔。声墨四六级，更安静的学习方式。",
        clauses=[
            "听清每一句，写好每一笔。",
            "声墨四六级，更安静的学习方式。",
        ],
    ),
]


# ============================================================================
# 基础 DSP 与母带工具（SciPy 高精度 48kHz float64）
# ============================================================================


def ensure_stereo(x: np.ndarray) -> np.ndarray:
    arr = np.asarray(x, dtype=np.float64)
    if arr.ndim == 1:
        return np.stack([arr, arr], axis=1)
    return arr


def pan_stereo(mono: np.ndarray, pan: float = 0.0) -> np.ndarray:
    pan = max(-1.0, min(1.0, float(pan)))
    ang = (pan + 1.0) * math.pi * 0.25
    return np.stack([mono * math.cos(ang), mono * math.sin(ang)], axis=1)


def db_to_lin(db: float) -> float:
    return 10.0 ** (db / 20.0)


def lin_to_db(lin: float, floor_db: float = -120.0) -> float:
    if lin <= 1e-12:
        return floor_db
    return max(floor_db, 20.0 * math.log10(lin))


def soft_limit(x: np.ndarray, ceiling_db: float = -1.8, knee: float = 0.85) -> np.ndarray:
    """透明软限幅器：低于 knee 线性无损，高于 knee 平滑渐近 ceiling，绝无削波毛刺。"""
    ceil = db_to_lin(ceiling_db)
    thresh = ceil * knee
    ax = np.abs(x)
    over = ax > thresh
    if not np.any(over):
        return x.copy()
    y = x.copy()
    margin = ceil - thresh
    excess = (ax[over] - thresh) / max(1e-9, margin)
    shaped = thresh + margin * np.tanh(excess)
    y[over] = np.sign(x[over]) * shaped
    return y


def butter_filter(x: np.ndarray, btype: str, cutoff: float | tuple[float, float], order: int = 2) -> np.ndarray:
    nyq = SR * 0.5
    if isinstance(cutoff, tuple):
        wn = (max(10.0, cutoff[0]) / nyq, min(nyq * 0.96, cutoff[1]) / nyq)
    else:
        wn = max(10.0, min(nyq * 0.96, cutoff)) / nyq
    sos = signal.butter(order, wn, btype=btype, output="sos")
    if x.ndim == 1:
        return signal.sosfilt(sos, x)
    out = np.empty_like(x, dtype=np.float64)
    for ch in range(x.shape[1]):
        out[:, ch] = signal.sosfilt(sos, x[:, ch])
    return out


def peaking_eq(x: np.ndarray, freq_hz: float, gain_db: float, q: float = 1.0) -> np.ndarray:
    """RBJ Audio EQ Cookbook 标准参量峰值均衡器。"""
    if abs(gain_db) < 1e-4:
        return x.copy()
    a = 10.0 ** (gain_db / 40.0)
    w0 = 2.0 * math.pi * freq_hz / SR
    cos_w0 = math.cos(w0)
    sin_w0 = math.sin(w0)
    alpha = sin_w0 / (2.0 * max(0.1, q))
    b = np.array([1.0 + alpha * a, -2.0 * cos_w0, 1.0 - alpha * a], dtype=np.float64)
    a_coef = np.array([1.0 + alpha / a, -2.0 * cos_w0, 1.0 - alpha / a], dtype=np.float64)
    b /= a_coef[0]
    a_coef /= a_coef[0]
    if x.ndim == 1:
        return signal.lfilter(b, a_coef, x)
    out = np.empty_like(x, dtype=np.float64)
    for ch in range(x.shape[1]):
        out[:, ch] = signal.lfilter(b, a_coef, x[:, ch])
    return out


def high_shelf_eq(x: np.ndarray, freq_hz: float, gain_db: float, s: float = 0.8) -> np.ndarray:
    """RBJ 高频搁架均衡器。"""
    if abs(gain_db) < 1e-4:
        return x.copy()
    a = 10.0 ** (gain_db / 40.0)
    w0 = 2.0 * math.pi * freq_hz / SR
    cos_w0 = math.cos(w0)
    sin_w0 = math.sin(w0)
    alpha = sin_w0 * 0.5 * math.sqrt((a + 1.0 / a) * (1.0 / s - 1.0) + 2.0)
    sq = 2.0 * math.sqrt(a) * alpha
    b = np.array(
        [
            a * ((a + 1.0) + (a - 1.0) * cos_w0 + sq),
            -2.0 * a * ((a - 1.0) + (a + 1.0) * cos_w0),
            a * ((a + 1.0) + (a - 1.0) * cos_w0 - sq),
        ],
        dtype=np.float64,
    )
    a_coef = np.array(
        [
            (a + 1.0) - (a - 1.0) * cos_w0 + sq,
            2.0 * ((a - 1.0) - (a + 1.0) * cos_w0),
            (a + 1.0) - (a - 1.0) * cos_w0 - sq,
        ],
        dtype=np.float64,
    )
    b /= a_coef[0]
    a_coef /= a_coef[0]
    if x.ndim == 1:
        return signal.lfilter(b, a_coef, x)
    out = np.empty_like(x, dtype=np.float64)
    for ch in range(x.shape[1]):
        out[:, ch] = signal.lfilter(b, a_coef, x[:, ch])
    return out


def fade_edges(x: np.ndarray, fade_in_ms: float = 4.0, fade_out_ms: float = 15.0) -> np.ndarray:
    y = x.copy()
    n = len(y)
    fi = min(n // 2, int(round(fade_in_ms * SR / 1000.0)))
    fo = min(n // 2, int(round(fade_out_ms * SR / 1000.0)))
    if fi > 1:
        env = 0.5 * (1.0 - np.cos(np.pi * np.arange(fi) / fi))
        y[:fi] *= env[:, None] if y.ndim == 2 else env
    if fo > 1:
        env = 0.5 * (1.0 + np.cos(np.pi * np.arange(fo) / fo))
        y[-fo:] *= env[:, None] if y.ndim == 2 else env
    return y


def k_weighted_lufs(stereo: np.ndarray) -> float:
    """近似 ITU-R BS.1770-4 K-加权综合响度测量（单位 LUFS）。"""
    st = ensure_stereo(stereo)
    # Stage 1: pre-filter high shelf (+4dB @ 1681Hz)
    y = high_shelf_eq(st, 1681.0, 4.0, s=0.71)
    # Stage 2: RLB highpass (~38Hz)
    y = butter_filter(y, "highpass", 38.0, order=2)
    # 仅按有效发声块（400ms 窗、高于 -55 dB 门限）计算集成响度，避免长静音拉低
    win = int(0.4 * SR)
    step = int(0.1 * SR)
    energies = []
    for i in range(0, max(1, len(y) - win + 1), step):
        blk = y[i : i + win]
        e = float(np.mean(blk[:, 0] ** 2) + np.mean(blk[:, 1] ** 2))
        if e > 10.0 ** (-5.5):
            energies.append(e)
    if not energies:
        mean_sq = float(np.mean(y[:, 0] ** 2) + np.mean(y[:, 1] ** 2))
    else:
        # 相对门限（-10 LU）
        ungated = float(np.mean(energies))
        rel_thresh = ungated * 0.1
        gated = [e for e in energies if e >= rel_thresh]
        mean_sq = float(np.mean(gated)) if gated else ungated
    if mean_sq <= 1e-12:
        return -120.0
    return -0.691 + 10.0 * math.log10(mean_sq)


def smooth_envelope(sig: np.ndarray, attack_ms: float, release_ms: float) -> np.ndarray:
    """快速块级平滑包络跟踪器（1ms 精度内插回采样率，极快且无锯齿）。"""
    abs_sig = np.abs(sig) if sig.ndim == 1 else np.max(np.abs(sig), axis=1)
    hop = 48  # 1.0 ms @ 48kHz
    n = len(abs_sig)
    n_blk = (n + hop - 1) // hop
    pad = n_blk * hop - n
    if pad > 0:
        abs_pad = np.pad(abs_sig, (0, pad))
    else:
        abs_pad = abs_sig
    blk_rms = np.sqrt(np.mean(abs_pad.reshape(n_blk, hop) ** 2, axis=1))

    dt = hop / SR
    a_att = math.exp(-dt / max(0.001, attack_ms / 1000.0))
    a_rel = math.exp(-dt / max(0.001, release_ms / 1000.0))
    env_blk = np.empty(n_blk, dtype=np.float64)
    val = 0.0
    for i in range(n_blk):
        x = float(blk_rms[i])
        if x > val:
            val = a_att * val + (1.0 - a_att) * x
        else:
            val = a_rel * val + (1.0 - a_rel) * x
        env_blk[i] = val

    # 线性插值回 48kHz
    x_blk = np.arange(n_blk) * hop
    return np.interp(np.arange(n), x_blk, env_blk)


def build_velvet_hall_ir(
    rt60: float = 2.4,
    pre_delay_ms: float = 22.0,
    lpf_hz: float = 3400.0,
    seed: int = 20260501,
) -> np.ndarray:
    """
    高质量电影级丝绒音乐厅立体声脉冲响应（无金属梳状滤波感）：
    - 分频段衰减（高频比低频衰减快 2.4 倍，模拟真实木质音乐厅空气吸收）
    - 左右非对称自然早反射簇
    - 极细腻无颗粒扩散尾音
    """
    rng = np.random.default_rng(seed)
    pre_n = int(round(pre_delay_ms * SR / 1000.0))
    ir_len = pre_n + int(round((rt60 * 1.15) * SR))
    t = np.arange(ir_len) / SR
    dt = np.maximum(0.0, t - pre_delay_ms / 1000.0)
    active = (t >= pre_delay_ms / 1000.0).astype(np.float64)

    # 低频温暖长尾 + 中高频较快吸收
    dec_lo = np.exp(-6.908 * dt / max(0.15, rt60)) * active
    dec_hi = np.exp(-6.908 * dt / max(0.08, rt60 * 0.42)) * active
    # 柔和起音避免尾音硬切入
    build = (1.0 - np.exp(-dt / 0.045)) * active

    ir = np.zeros((ir_len, 2), dtype=np.float64)
    for ch in range(2):
        n_lo = butter_filter(rng.standard_normal(ir_len), "lowpass", 1100.0, order=2)
        n_hi = butter_filter(rng.standard_normal(ir_len), "bandpass", (900.0, lpf_hz), order=2)
        ir[:, ch] = (n_lo * dec_lo * 0.72 + n_hi * dec_hi * 0.55) * build

    # 左右独立音乐厅侧墙/天花板早反射
    early_l = [(0.000, 0.42), (0.011, 0.34), (0.019, 0.28), (0.031, 0.22), (0.047, 0.16)]
    early_r = [(0.003, 0.40), (0.014, 0.33), (0.024, 0.26), (0.037, 0.20), (0.053, 0.15)]
    for d_s, amp in early_l:
        idx = pre_n + int(round(d_s * SR))
        if idx < ir_len:
            ir[idx, 0] += amp * 2.2
    for d_s, amp in early_r:
        idx = pre_n + int(round(d_s * SR))
        if idx < ir_len:
            ir[idx, 1] += amp * 2.2

    ir = butter_filter(ir, "highpass", 75.0, order=2)
    ir = butter_filter(ir, "lowpass", lpf_hz, order=2)
    # 归一化能量
    rms_e = math.sqrt(float(np.sum(ir[:, 0] ** 2) + np.sum(ir[:, 1] ** 2)) * 0.5)
    if rms_e > 1e-9:
        ir /= rms_e
    return ir


def convolve_reverb(stereo: np.ndarray, ir: np.ndarray, wet: float = 0.32, dry: float = 0.88) -> np.ndarray:
    st = ensure_stereo(stereo)
    n = len(st)
    out_wet = np.zeros((n, 2), dtype=np.float64)
    for ch in range(2):
        conv = signal.fftconvolve(st[:, ch], ir[:, ch], mode="full")
        out_wet[:, ch] = conv[:n]
    return st * dry + out_wet * wet


def pink_noise(n: int, rng: np.random.Generator) -> np.ndarray:
    w = rng.standard_normal(n)
    spec = np.fft.rfft(w)
    freqs = np.fft.rfftfreq(n, d=1.0 / SR)
    scale = np.zeros_like(freqs)
    mask = freqs >= 18.0
    scale[mask] = 1.0 / np.sqrt(freqs[mask] / 120.0)
    out = np.fft.irfft(spec * scale, n=n)
    pk = float(np.max(np.abs(out)))
    return out / pk if pk > 1e-9 else out


def decode_audio_to_f64(path: Path, channels: int = 2) -> np.ndarray:
    """用 ffmpeg 解码任意音频为 48kHz float64 numpy 数组。"""
    cmd = [
        "ffmpeg",
        "-hide_banner",
        "-loglevel",
        "error",
        "-i",
        str(path),
        "-f",
        "f32le",
        "-ar",
        str(SR),
        "-ac",
        str(channels),
        "-",
    ]
    res = subprocess.run(cmd, capture_output=True, check=True)
    arr = np.frombuffer(res.stdout, dtype=np.float32).astype(np.float64)
    if channels == 1:
        return arr
    return arr.reshape(-1, channels)


def export_mp3(audio: np.ndarray, out_path: Path, bitrate: str = "256k") -> None:
    """将精确 float64 音频直接写入 24-bit WAV 并使用 libmp3lame 编码为 48kHz 立体声 MP3。"""
    out_path.parent.mkdir(parents=True, exist_ok=True)
    st = ensure_stereo(audio)
    st = np.clip(st, -0.995, 0.995)
    # 写入 24-bit / 16-bit PCM（用 16-bit 带极轻 TPDF 抖动防静音尾量化台阶）
    rng = np.random.default_rng(1337)
    # 对绝对静默区（< 1e-8）不加抖动，保证 57.2-60.0s 严格 -inf dBFS！
    active_mask = np.max(np.abs(st), axis=1, keepdims=True) > 1e-7
    dither = (rng.uniform(-0.5, 0.5, st.shape) + rng.uniform(-0.5, 0.5, st.shape)) / 32768.0
    pcm16 = np.round(np.clip(st + dither * active_mask, -0.999, 0.999) * 32767.0).astype(np.int16)

    with tempfile.NamedTemporaryFile(suffix=".wav", delete=False) as tmp:
        tmp_wav = Path(tmp.name)

    try:
        with wave.open(str(tmp_wav), "wb") as wf:
            wf.setnchannels(2)
            wf.setsampwidth(2)
            wf.setframerate(SR)
            wf.writeframes(pcm16.tobytes())

        cmd = [
            "ffmpeg",
            "-y",
            "-hide_banner",
            "-loglevel",
            "error",
            "-i",
            str(tmp_wav),
            "-ar",
            str(SR),
            "-ac",
            "2",
            "-c:a",
            "libmp3lame",
            "-b:a",
            bitrate,
            str(out_path),
        ]
        subprocess.run(cmd, check=True)
    finally:
        if tmp_wav.exists():
            tmp_wav.unlink()


def measure_mp3_metrics(mp3_path: Path, compute_attack: bool = True) -> dict[str, Any]:
    """用 ffprobe + ffmpeg volumedetect + 解码 PCM 全面校验音频技术指标（24fps）。"""
    probe = subprocess.run(
        [
            "ffprobe",
            "-v",
            "error",
            "-print_format",
            "json",
            "-show_format",
            "-show_streams",
            str(mp3_path),
        ],
        capture_output=True,
        text=True,
        check=True,
    )
    info = json.loads(probe.stdout)
    stream = info["streams"][0]
    dur = float(info["format"]["duration"])
    sr = int(stream["sample_rate"])
    ch = int(stream["channels"])

    vol = subprocess.run(
        [
            "ffmpeg",
            "-hide_banner",
            "-i",
            str(mp3_path),
            "-af",
            "volumedetect",
            "-f",
            "null",
            "NUL" if os.name == "nt" else "/dev/null",
        ],
        capture_output=True,
        text=True,
        check=True,
    )
    max_vol = None
    mean_vol = None
    for line in vol.stderr.splitlines():
        if "max_volume:" in line:
            max_vol = float(line.split("max_volume:")[1].strip().split()[0])
        elif "mean_volume:" in line:
            mean_vol = float(line.split("mean_volume:")[1].strip().split()[0])

    result: dict[str, Any] = {
        "duration_sec": round(dur, 4),
        "duration_frames_24fps": int(round(dur * FPS)),
        "sample_rate": sr,
        "channels": ch,
        "max_volume_db": max_vol,
        "mean_volume_db": mean_vol,
    }

    if compute_attack:
        pcm = decode_audio_to_f64(mp3_path, channels=2)
        mono_abs = np.max(np.abs(pcm), axis=1)
        win_n = max(1, int(0.005 * SR))
        env = np.convolve(mono_abs, np.ones(win_n) / win_n, mode="same")
        peak_idx = int(np.argmax(env))
        peak_sec = peak_idx / SR
        result["attack_peak_sec"] = round(peak_sec, 4)
        result["attack_peak_frames_24fps"] = round(peak_sec * FPS, 2)
    return result


# ============================================================================
# 第一部分：专业中文旁白生成与广播级母带链（edge-tts + SciPy）
# ============================================================================


async def synthesize_tts_segment(spec: SegmentSpec) -> tuple[bytes, list[dict[str, Any]]]:
    comm = edge_tts.Communicate(
        spec.text,
        voice=VOICE_NAME,
        rate=spec.rate,
        pitch=VOICE_PITCH,
        boundary="WordBoundary",
    )
    audio_bytes = bytearray()
    words: list[dict[str, Any]] = []
    async for chunk in comm.stream():
        ctype = chunk["type"]
        if ctype == "audio":
            audio_bytes.extend(chunk["data"])
        elif ctype in ("WordBoundary", "SentenceBoundary"):
            words.append(
                {
                    "start": chunk["offset"] / 1e7,
                    "end": (chunk["offset"] + chunk["duration"]) / 1e7,
                    "text": chunk["text"],
                }
            )
    if not audio_bytes:
        raise RuntimeError(f"TTS returned empty audio for {spec.seg_id}")
    return bytes(audio_bytes), words


def master_voice_mono(mono: np.ndarray) -> np.ndarray:
    """
    广播级人声精修母带链（针对 zh-CN-YunyangNeural 沉稳男声定制）：
    1. 80Hz 4 阶高通去除底噪与次声
    2. 200Hz +1.5dB 温暖胸腔感
    3. 3.2kHz +1.5dB 人声存在感与清晰度
    4. 7.0kHz 温和动态去齿音（De-esser，仅压尖锐齿音不发闷）
    5. 平稳柔和压缩（2.4:1）统一句首句尾响度
    6. 极克制小房间早反射（wet=0.045）去除 TTS 机械干涩感
    7. 响度对齐至 -16.0 LUFS，峰值严格 <= -2.5 dBFS
    """
    # 1-3: 高通 + 温暖 + 清晰度 EQ
    x = butter_filter(mono, "highpass", 80.0, order=4)
    x = peaking_eq(x, 200.0, +1.5, q=1.1)
    x = peaking_eq(x, 3200.0, +1.5, q=1.35)
    # 极微弱空气高频平滑（去掉 TTS 10kHz+ 压缩伪影）
    x = butter_filter(x, "lowpass", 13500.0, order=2)

    # 4: 7kHz 动态去齿音（只衰减高于门限的 6–9.5kHz 频段）
    sibilance = butter_filter(x, "bandpass", (5800.0, 9600.0), order=2)
    sib_env = smooth_envelope(sibilance, attack_ms=3.0, release_ms=40.0)
    sib_thresh = db_to_lin(-28.0)
    sib_over = np.maximum(0.0, sib_env - sib_thresh) / max(1e-6, sib_thresh)
    sib_att = 1.0 / (1.0 + 0.55 * sib_over)  # 最多温和压低约 -3.5 dB
    x = x - sibilance * (1.0 - sib_att)

    # 5: 柔和广播级压缩器
    env = smooth_envelope(x, attack_ms=10.0, release_ms=140.0)
    thresh = db_to_lin(-18.5)
    ratio = 2.4
    gain = np.ones_like(env)
    over = env > thresh
    if np.any(over):
        over_db = 20.0 * np.log10(np.maximum(1e-9, env[over] / thresh))
        gain_db = -over_db * (1.0 - 1.0 / ratio)
        gain[over] = 10.0 ** (gain_db / 20.0)
    x = x * gain

    # 6: 极克制播音间小房间早反射（wet = 0.045 <= 0.06）
    rng = np.random.default_rng(7701)
    ir_len = int(0.11 * SR)
    t_ir = np.arange(ir_len) / SR
    ir_l = rng.standard_normal(ir_len) * np.exp(-t_ir / 0.022) * 0.12
    ir_r = rng.standard_normal(ir_len) * np.exp(-t_ir / 0.024) * 0.12
    for d_ms, a_l, a_r in [(4.2, 0.85, 0.70), (8.7, 0.52, 0.62), (14.5, 0.30, 0.28)]:
        idx = int(round(d_ms * SR / 1000.0))
        if idx < ir_len:
            ir_l[idx] += a_l
            ir_r[idx] += a_r
    room_ir = butter_filter(np.stack([ir_l, ir_r], axis=1), "lowpass", 4200.0, order=2)
    room_ir = butter_filter(room_ir, "highpass", 180.0, order=2)
    norm_e = math.sqrt(float(np.sum(room_ir[:, 0] ** 2) + np.sum(room_ir[:, 1] ** 2)) * 0.5)
    room_ir /= max(1e-9, norm_e)

    st = convolve_reverb(ensure_stereo(x), room_ir, wet=0.045, dry=1.0)
    st = fade_edges(st, fade_in_ms=10.0, fade_out_ms=22.0)

    # 7: 精准对齐到 -16.0 LUFS，预留 0.35dB 给 MP3 编解码瞬态过冲，确保编码后峰值严格 <= -2.5 dBFS
    cur_lufs = k_weighted_lufs(st)
    delta_db = -16.0 - cur_lufs
    st *= db_to_lin(delta_db)
    st = soft_limit(st, ceiling_db=-2.95, knee=0.80)
    pk = float(np.max(np.abs(st)))
    max_allowed = db_to_lin(-2.90)
    if pk > max_allowed:
        st *= max_allowed / pk
    return st


def align_clauses_to_words(
    clauses: list[str],
    words: list[dict[str, Any]],
    seg_start_global: float,
    seg_end_global: float,
    act: int,
    seg_id: str,
) -> list[dict[str, Any]]:
    """根据精确的 WordBoundary，把每条中文分句字幕对齐到毫秒和 24fps 帧号。"""

    def clean_chars(s: str) -> str:
        return "".join(ch for ch in s if ch not in "，。；、！？「」“”《》,.!?;: ")

    # 展开逐字符时间槽，确保即便 edge-tts 分词跨越标点也能精准定位起止
    char_times: list[tuple[str, float, float]] = []
    for w in words:
        ct = clean_chars(w["text"])
        if not ct:
            continue
        dur = max(0.01, w["end"] - w["start"])
        step = dur / len(ct)
        for ci, ch in enumerate(ct):
            char_times.append((ch, w["start"] + ci * step, w["start"] + (ci + 1) * step))

    subtitles: list[dict[str, Any]] = []
    cursor = 0
    for idx, clause in enumerate(clauses):
        c_clean = clean_chars(clause)
        n_ch = len(c_clean)
        if cursor < len(char_times):
            start_local = char_times[cursor][1]
            end_idx = min(len(char_times) - 1, cursor + max(0, n_ch - 1))
            end_local = char_times[end_idx][2]
            cursor = end_idx + 1
        else:
            start_local = 0.0
            end_local = seg_end_global - seg_start_global

        g_start = seg_start_global + start_local
        g_end = min(seg_end_global, seg_start_global + end_local + 0.10)
        # 字幕展示去掉行尾逗号/分号（保留句号更优雅），同时保留原始分句
        display_text = clause.rstrip("，；")
        sf = int(round(g_start * FPS))
        ef = int(round(g_end * FPS))
        subtitles.append(
            {
                "id": f"{seg_id}_c{idx + 1}",
                "segment_id": seg_id,
                "act": act,
                "text": display_text,
                "raw_text": clause,
                "start_sec": round(g_start, 3),
                "end_sec": round(g_end, 3),
                "start_frame": sf,
                "end_frame": ef,
                "duration_frames": max(1, ef - sf),
            }
        )
    # 防止相邻两句字幕在 0.10s 尾延后发生帧重叠
    for i in range(len(subtitles) - 1):
        if subtitles[i]["end_sec"] > subtitles[i + 1]["start_sec"] - 0.04:
            new_end = max(subtitles[i]["start_sec"] + 0.2, subtitles[i + 1]["start_sec"] - 0.04)
            subtitles[i]["end_sec"] = round(new_end, 3)
            subtitles[i]["end_frame"] = int(round(new_end * FPS))
            subtitles[i]["duration_frames"] = max(1, subtitles[i]["end_frame"] - subtitles[i]["start_frame"])
    return subtitles


async def build_all_vo() -> tuple[np.ndarray, list[dict[str, Any]], list[dict[str, Any]]]:
    """生成 5 段精修旁白与 60.000s 完整旁白轨道。"""
    vo_full = np.zeros((TOTAL_SAMPLES, 2), dtype=np.float64)
    seg_records: list[dict[str, Any]] = []
    all_subtitles: list[dict[str, Any]] = []

    for spec in VO_SEGMENTS:
        print(f"  [VO] 合成 {spec.seg_id} (Act {spec.act}, rate={spec.rate})...")
        raw_mp3_bytes, raw_words = await synthesize_tts_segment(spec)

        with tempfile.NamedTemporaryFile(suffix=".mp3", delete=False) as tmp:
            tmp.write(raw_mp3_bytes)
            tmp_p = Path(tmp.name)
        try:
            raw_mono = decode_audio_to_f64(tmp_p, channels=1)
        finally:
            if tmp_p.exists():
                tmp_p.unlink()

        # 精确检测有效语音边界（-44 dBFS RMS，前后留 22ms / 45ms 自然气口防截字）
        win = int(0.012 * SR)
        rms = np.sqrt(np.convolve(raw_mono**2, np.ones(win) / win, mode="same"))
        nz = np.where(rms > db_to_lin(-44.0))[0]
        trim_i0 = max(0, int(nz[0]) - int(0.022 * SR)) if len(nz) else 0
        trim_i1 = min(len(raw_mono), int(nz[-1]) + int(0.055 * SR)) if len(nz) else len(raw_mono)
        trim_start_sec = trim_i0 / SR

        trimmed = raw_mono[trim_i0:trim_i1].copy()
        words = [
            {
                "start": max(0.0, w["start"] - trim_start_sec),
                "end": max(0.0, w["end"] - trim_start_sec),
                "text": w["text"],
            }
            for w in raw_words
        ]

        # 如配置了 tighten_gap（仅 seg1 句号空白过长），在纯静音正中做 24ms 余弦交叉淡化收紧
        if spec.tighten_gap is not None:
            w_prev, w_next, keep_gap = spec.tighten_gap
            for i in range(len(words) - 1):
                if words[i]["text"].endswith(w_prev) and words[i + 1]["text"].startswith(w_next):
                    gap_start = words[i]["end"] + 0.045  # 保留字尾自然收音
                    gap_end = words[i + 1]["start"] - 0.035  # 保留下字呼吸起音
                    cur_gap = words[i + 1]["start"] - words[i]["end"]
                    cut_sec = cur_gap - keep_gap
                    if cut_sec > 0.03 and (gap_end - gap_start) > cut_sec + 0.03:
                        mid = 0.5 * (gap_start + gap_end)
                        c0 = int(round((mid - 0.5 * cut_sec) * SR))
                        c1 = int(round((mid + 0.5 * cut_sec) * SR))
                        xf = int(round(0.018 * SR))
                        left = trimmed[: c0 + xf]
                        right = trimmed[c1 - xf :]
                        fade = 0.5 * (1.0 - np.cos(np.pi * np.arange(2 * xf) / (2 * xf)))
                        joined = np.concatenate(
                            [
                                left[: -2 * xf],
                                left[-2 * xf :] * (1.0 - fade) + right[: 2 * xf] * fade,
                                right[2 * xf :],
                            ]
                        )
                        actual_cut = (len(trimmed) - len(joined)) / SR
                        trimmed = joined
                        for j in range(i + 1, len(words)):
                            words[j]["start"] -= actual_cut
                            words[j]["end"] -= actual_cut
                        print(f"       -> 句间停顿自然收紧 {actual_cut:.3f}s (保留 {cur_gap - actual_cut:.3f}s)")
                    break

        # 广播级人声精修母带处理
        mastered = master_voice_mono(trimmed)
        seg_dur = len(mastered) / SR
        start_sec = spec.target_start_sec
        end_sec = start_sec + seg_dur

        # 安全防御：若超出窗口上限，微向前对齐（仍确保留在所属 Act 内且有入场呼吸）
        if end_sec > spec.max_end_sec:
            shift = end_sec - spec.max_end_sec + 0.03
            start_sec = max(spec.act_window_sec[0] + 0.55, start_sec - shift)
            end_sec = start_sec + seg_dur
            if end_sec > spec.max_end_sec:
                raise RuntimeError(
                    f"{spec.seg_id} 超出窗口上限: end={end_sec:.3f}s > max={spec.max_end_sec:.3f}s"
                )

        # 导出独立段 MP3
        seg_path = OUT_DIR / f"vo_{spec.seg_id}.mp3"
        export_mp3(mastered, seg_path, bitrate="192k")
        seg_metrics = measure_mp3_metrics(seg_path, compute_attack=False)

        # 写入 60.000s 总旁白轨道
        i0 = int(round(start_sec * SR))
        i1 = min(TOTAL_SAMPLES, i0 + len(mastered))
        vo_full[i0:i1] += mastered[: i1 - i0]

        # 生成分句字幕时间表
        clauses_meta = align_clauses_to_words(
            spec.clauses, words, start_sec, end_sec, spec.act, spec.seg_id
        )
        all_subtitles.extend(clauses_meta)

        seg_records.append(
            {
                "id": spec.seg_id,
                "act": spec.act,
                "file": f"vo_{spec.seg_id}.mp3",
                "voice": VOICE_NAME,
                "rate": spec.rate,
                "pitch": VOICE_PITCH,
                "text": spec.text,
                "act_window_sec": list(spec.act_window_sec),
                "start_sec": round(start_sec, 3),
                "end_sec": round(end_sec, 3),
                "duration_sec": round(seg_dur, 3),
                "start_frame": int(round(start_sec * FPS)),
                "end_frame": int(round(end_sec * FPS)),
                "lufs_approx": round(k_weighted_lufs(mastered), 2),
                "metrics": seg_metrics,
                "clauses": clauses_meta,
            }
        )
        print(
            f"       -> {start_sec:.3f}s..{end_sec:.3f}s "
            f"(f{int(round(start_sec*FPS))}..f{int(round(end_sec*FPS))}), "
            f"max={seg_metrics['max_volume_db']}dB, LUFS≈{k_weighted_lufs(mastered):.1f}"
        )

    # 确保 57.2s-60.0s 绝对静音
    vo_full[SILENCE_START_SAMPLE:] = 0.0
    vo_full_path = OUT_DIR / "vo_full.mp3"
    export_mp3(vo_full, vo_full_path, bitrate="256k")
    return vo_full, seg_records, all_subtitles


# ============================================================================
# 第二部分：原创 Minimal Felt Piano + Warm Analog Ambient（物理声学建模）
# ============================================================================


def midi_to_hz(midi: float) -> float:
    return 440.0 * (2.0 ** ((midi - 69.0) / 12.0))


def synth_felt_piano_note(
    midi: int,
    duration: float,
    velocity: float,
    rng: np.random.Generator,
    brightness: float = 1.0,
) -> np.ndarray:
    """
    Nils Frahm / Ólafur Arnalds 风格毡音钢琴（Felt Piano）单音物理建模：
    - 琴弦刚度非谐性 f_k = k * f0 * sqrt(1 + B * k^2)
    - 双弦/三弦微失谐（温暖自然拍频）
    - 羊毛毡高频吸收谱（温润如丝，零电子金属峰）
    - 双阶段衰减（Prompt + 延音踏板 Aftersound）
    - 柔和木槌起音（5–11ms）+ 极细腻毛毡击弦机械轻响
    - 演奏者视角自然立体声声像（低音偏左、高音偏右）
    """
    f0 = midi_to_hz(midi)
    n = int(round(duration * SR))
    t = np.arange(n, dtype=np.float64) / SR
    vel = max(0.15, min(1.0, float(velocity)))

    # 琴弦刚度非谐性系数随音区平滑增长
    inharm_b = 0.00010 + 0.00055 * ((max(36, min(88, midi)) - 36.0) / 52.0) ** 2.1

    # 毡音钢琴的高频滚降随音高与力度动态调整
    nyq = SR * 0.45
    max_harm = min(10, int(nyq / max(20.0, f0)))
    # 基础衰减时间：低音绵长（~4.2s），高音较轻灵（~1.9s）
    base_tau = 4.3 * (0.48 ** ((midi - 41.0) / 36.0))
    base_tau = max(1.3, min(6.5, base_tau))

    sig = np.zeros(n, dtype=np.float64)
    # 羊毛毡柔化起音：轻音起音 10ms，重音 4.5ms
    atk_s = 0.011 - 0.0065 * vel
    atk_env = 1.0 - np.exp(-t / atk_s)

    # 双弦微失谐（中低音以上为双/三弦，增加真实木质厚度）
    detunes = [1.0] if midi < 44 else [0.99955, 1.00048]
    # 锤击位置（距弦端 1/7.4 处）抑制第 7、8 阶刺耳泛音
    strike_pos = 1.0 / 7.4

    for k in range(1, max_harm + 1):
        fk = k * f0 * math.sqrt(1.0 + inharm_b * (k * k))
        if fk > 8400.0:  # 保留丝绒高频泛音光晕，去除刺耳极高频
            break
        # 锤击点频谱因子 + 温和羊毛毡高频吸收（温暖通透、晶莹不闷）
        hammer_notch = abs(math.sin(math.pi * k * strike_pos)) + 0.22
        felt_rolloff = (1.0 / (k ** (1.36 - 0.22 * vel * brightness))) * math.exp(-0.135 * (k - 1) / max(0.5, brightness))
        amp = hammer_notch * felt_rolloff * (0.78 if k == 1 else (0.64 if k == 2 else (0.50 if k == 3 else 0.42)))

        # 高阶泛音衰减快于基频，击键瞬态通透、延音圆润温暖
        tau_fast = base_tau / (k ** 1.40) * 0.48
        tau_slow = base_tau / (k ** 1.15)
        env_k = atk_env * (0.45 * np.exp(-t / max(0.04, tau_fast)) + 0.55 * np.exp(-t / max(0.10, tau_slow)))

        # 随机微相位，防止各泛音同相堆出电子尖峰
        ph0 = rng.uniform(0.0, 2.0 * math.pi)
        partial = np.zeros(n, dtype=np.float64)
        for d in detunes:
            partial += np.sin(2.0 * math.pi * (fk * d) * t + ph0 + (0.0 if d <= 1.0 else 0.7))
        partial /= len(detunes)
        sig += partial * env_k * amp

    # 极微弱近场拾音羊毛毡击弦机械声 + 木质键床微响（亲密、有机、绝不喧宾）
    mech_len = min(n, int(0.08 * SR))
    tm = t[:mech_len]
    felt_noise = butter_filter(rng.standard_normal(mech_len), "bandpass", (320.0, 2200.0), order=2)
    felt_thump = felt_noise * np.exp(-tm / 0.014) * (1.0 - np.exp(-tm / 0.0022)) * (0.042 * vel)
    wood_body = np.sin(2.0 * math.pi * (128.0 + 0.4 * (midi - 48)) * tm) * np.exp(-tm / 0.011) * (0.018 * vel)
    sig[:mech_len] += felt_thump + wood_body

    # 尾部自然阻尼淡出
    sig = fade_edges(sig, fade_in_ms=2.0, fade_out_ms=min(120.0, duration * 220.0))
    sig *= vel * 0.65

    # 钢琴声像：C2(36) -> -0.38, C6(84) -> +0.38
    pan = -0.38 + 0.76 * max(0.0, min(1.0, (midi - 36.0) / 48.0))
    return pan_stereo(sig, pan)


def synth_warm_pad_chord(
    midis: list[int],
    duration: float,
    gain: float,
    cutoff_lo: float,
    cutoff_hi: float,
    rng: np.random.Generator,
    fade_in_s: float = 1.1,
    fade_out_s: float = 1.4,
    lfo_hz: float = 0.18,
) -> np.ndarray:
    """温暖模拟低通 Ambient Pad（多失谐暖波 + 缓慢呼吸起伏 + 丝绒低通）。"""
    n = int(round(duration * SR))
    t = np.arange(n, dtype=np.float64) / SR
    st = np.zeros((n, 2), dtype=np.float64)

    for idx, m in enumerate(midis):
        f = midi_to_hz(m)
        # 缓慢有机微漂移模拟模拟合成器温润厚实感
        drift_l = 1.0 + 0.0014 * np.sin(2.0 * math.pi * (0.11 + 0.03 * idx) * t + rng.uniform(0, 6.28))
        drift_r = 1.0 + 0.0016 * np.sin(2.0 * math.pi * (0.13 + 0.02 * idx) * t + rng.uniform(0, 6.28))
        ph_l = 2.0 * math.pi * f * np.cumsum(drift_l) / SR + rng.uniform(0, 6.28)
        ph_r = 2.0 * math.pi * f * np.cumsum(drift_r) / SR + rng.uniform(0, 6.28)

        # 温和暖波：基频 + 极轻柔二次/三次谐波（零锯齿尖锐感）
        w_l = np.sin(ph_l) * 0.72 + np.sin(2.0 * ph_l) * 0.16 + np.sin(3.0 * ph_l) * 0.04
        w_r = np.sin(ph_r) * 0.72 + np.sin(2.0 * ph_r) * 0.16 + np.sin(3.0 * ph_r) * 0.04
        pan = -0.45 + 0.90 * (idx / max(1, len(midis) - 1))
        ang = (pan + 1.0) * math.pi * 0.25
        st[:, 0] += w_l * math.cos(ang) * 0.75 + w_r * math.sin(ang) * 0.25
        st[:, 1] += w_r * math.sin(ang) * 0.75 + w_l * math.cos(ang) * 0.25

    st /= max(1.0, math.sqrt(len(midis)))

    # 缓慢呼吸包络（两路不同截止频率低通平滑混合，完全无滤波拉链噪声！）
    low_ver = butter_filter(st, "lowpass", cutoff_lo, order=2)
    hi_ver = butter_filter(st, "lowpass", cutoff_hi, order=2)
    breath = 0.5 * (1.0 - np.cos(2.0 * math.pi * lfo_hz * t))
    mixed = low_ver * (1.0 - breath[:, None]) + hi_ver * breath[:, None]

    # 平滑进出包络
    env = np.ones(n, dtype=np.float64)
    fi = min(n // 2, int(round(fade_in_s * SR)))
    fo = min(n // 2, int(round(fade_out_s * SR)))
    if fi > 1:
        env[:fi] = 0.5 * (1.0 - np.cos(np.pi * np.arange(fi) / fi))
    if fo > 1:
        env[-fo:] = 0.5 * (1.0 + np.cos(np.pi * np.arange(fo) / fo))
    return mixed * env[:, None] * gain


def synth_cello_phrase(
    midi: int,
    duration: float,
    gain: float,
    rng: np.random.Generator,
    pan: float = -0.18,
) -> np.ndarray:
    """温暖电影大提琴长音（弓弦泛音 + 琴箱共振 + 延迟渐入揉弦）。"""
    f0 = midi_to_hz(midi)
    n = int(round(duration * SR))
    t = np.arange(n, dtype=np.float64) / SR

    # 延迟揉弦：起弓 0.45s 保持纯正音准，随后自然渐入 4.7Hz ±4.5 cents 温暖揉弦
    vib_depth = 0.0026 * np.clip((t - 0.40) / 0.85, 0.0, 1.0)
    inst_f = f0 * (1.0 + vib_depth * np.sin(2.0 * math.pi * 4.7 * t))
    phase = 2.0 * math.pi * np.cumsum(inst_f) / SR

    # 柔和弓弦频谱（温和滚降，不刺耳）
    sig = (
        np.sin(phase) * 0.65
        + np.sin(2.0 * phase + 0.4) * 0.36
        + np.sin(3.0 * phase + 0.9) * 0.20
        + np.sin(4.0 * phase + 1.2) * 0.10
        + np.sin(5.0 * phase + 0.2) * 0.05
    )
    # 极微弱松香弓弦摩擦空气纹理
    bow_air = butter_filter(rng.standard_normal(n), "bandpass", (1200.0, 2800.0), order=2) * 0.014
    sig = sig + bow_air

    # 大提琴木质琴箱共振峰塑形
    sig = peaking_eq(sig, 185.0, +2.5, q=1.4)
    sig = peaking_eq(sig, 520.0, +1.5, q=1.2)
    sig = butter_filter(sig, "lowpass", 1950.0, order=2)

    # 缓慢表情弓速包络（swell）
    env = np.ones(n, dtype=np.float64)
    fi = min(n // 2, int(round(0.95 * SR)))
    fo = min(n // 2, int(round(1.15 * SR)))
    env[:fi] = 0.5 * (1.0 - np.cos(np.pi * np.arange(fi) / fi))
    env[-fo:] = 0.5 * (1.0 + np.cos(np.pi * np.arange(fo) / fo))
    # 中段自然气息起伏
    swell = 0.86 + 0.14 * np.sin(np.pi * t / max(0.1, duration))
    return pan_stereo(sig * env * swell * gain, pan)


def synth_velvet_strings_chord(
    midis: list[int],
    duration: float,
    gain: float,
    rng: np.random.Generator,
    fade_in_s: float = 1.6,
    fade_out_s: float = 1.8,
) -> np.ndarray:
    """丝绒高频弦乐气垫（合奏微失谐 + 柔和揉弦 + 空气高频滤波）。"""
    n = int(round(duration * SR))
    t = np.arange(n, dtype=np.float64) / SR
    st = np.zeros((n, 2), dtype=np.float64)
    for idx, m in enumerate(midis):
        f0 = midi_to_hz(m)
        # 每声部 2 把小/中提琴轻微不同步揉弦，形成宽广合奏感
        for v_i, pan_off in enumerate([-0.15, 0.15]):
            vf = 4.4 + 0.35 * idx + 0.25 * v_i
            det = 1.0 + (0.0012 if v_i == 0 else -0.0013)
            inst_f = f0 * det * (1.0 + 0.0018 * np.sin(2.0 * math.pi * vf * t + rng.uniform(0, 6.28)))
            ph = 2.0 * math.pi * np.cumsum(inst_f) / SR + rng.uniform(0, 6.28)
            tone = np.sin(ph) * 0.62 + np.sin(2.0 * ph) * 0.28 + np.sin(3.0 * ph) * 0.14 + np.sin(4.0 * ph) * 0.06
            pan = max(-0.65, min(0.65, -0.35 + 0.70 * (idx / max(1, len(midis) - 1)) + pan_off))
            st += pan_stereo(tone, pan)
    st /= max(1.0, len(midis) * 1.45)
    st = butter_filter(st, "bandpass", (380.0, 5200.0), order=2)

    env = np.ones(n, dtype=np.float64)
    fi = min(n // 2, int(round(fade_in_s * SR)))
    fo = min(n // 2, int(round(fade_out_s * SR)))
    if fi > 1:
        env[:fi] = 0.5 * (1.0 - np.cos(np.pi * np.arange(fi) / fi))
    if fo > 1:
        env[-fo:] = 0.5 * (1.0 + np.cos(np.pi * np.arange(fo) / fo))
    return st * env[:, None] * gain


def synth_act2_organic_pulse(duration: float, rng: np.random.Generator) -> np.ndarray:
    """
    Act 2（8.0s–20.0s）暗场录音棚有机低频脉动与精致声波呼吸纹理：
    绝非舞曲鼓点，而是电影级低频心跳般温和脉动 + 细丝般声波扫频气韵。
    """
    n = int(round(duration * SR))
    t = np.arange(n, dtype=np.float64) / SR
    st = np.zeros((n, 2), dtype=np.float64)

    # 1. 电影级低频暖脉动（按 68.57 BPM = 0.875s 拍距轻柔呼吸，Dm -> Bb -> Gm 根音跟随）
    beat = 0.875
    roots = [(0.0, 38), (4.0, 34), (8.0, 43)]  # D2, Bb1, G2
    for b_idx in range(13):
        bt = 0.25 + b_idx * beat
        if bt >= duration - 0.8:
            break
        root_m = roots[0][1]
        for rt, rm in roots:
            if bt >= rt:
                root_m = rm
        f_sub = midi_to_hz(root_m)
        p_dur = 0.72
        i0 = int(round(bt * SR))
        i1 = min(n, i0 + int(round(p_dur * SR)))
        lt = np.arange(i1 - i0) / SR
        # 丝滑钟形低频呼吸（无硬瞬态 kick 感！）
        env = (1.0 - np.exp(-lt / 0.085)) * np.exp(-lt / 0.28)
        sub = np.sin(2.0 * math.pi * f_sub * lt) * 0.85 + np.sin(2.0 * math.pi * f_sub * 2.0 * lt) * 0.14
        accent = 0.95 if (b_idx % 2 == 0) else 0.58
        st[i0:i1] += pan_stereo(sub * env * accent * 0.16, 0.0)

    # 2. 极细腻声波空气呼吸扫频纹理（模拟暗场琥珀声波流动）
    air = pink_noise(n, rng)
    band_lo = butter_filter(air, "bandpass", (320.0, 780.0), order=2)
    band_hi = butter_filter(air, "bandpass", (700.0, 1850.0), order=2)
    sweep_lfo = 0.5 * (1.0 - np.cos(2.0 * math.pi * 0.25 * t))
    tex_mono = band_lo * (1.0 - sweep_lfo) + band_hi * sweep_lfo
    pan_lfo = 0.35 * np.sin(2.0 * math.pi * 0.17 * t)
    ang = (pan_lfo + 1.0) * math.pi * 0.25
    st[:, 0] += tex_mono * np.cos(ang) * 0.042
    st[:, 1] += tex_mono * np.sin(ang) * 0.042

    # 首尾顺滑进出
    return fade_edges(st, fade_in_ms=900.0, fade_out_ms=1300.0)


def synth_act4_muted_pulse(duration: float, rng: np.random.Generator) -> np.ndarray:
    """
    Act 4（32.0s–46.0s）克制的微弱敲击节奏纹理（Brushed / Muted Pulse）：
    柔和的闷音低频推进 + 极轻微纸刷质感，在 42–45s 达温和情感高点，绝不吵闹。
    """
    n = int(round(duration * SR))
    st = np.zeros((n, 2), dtype=np.float64)
    beat = 0.875  # 68.57 BPM，16 拍 = 14.000s 精确整除！

    # 和声低音脉冲：Bb -> A -> G -> C
    bass_seq = [46, 46, 46, 46, 45, 45, 45, 45, 43, 43, 43, 43, 48, 48, 48, 48]
    for step in range(32):  # 八分音符网格（0.4375s）
        t_pos = step * (beat * 0.5)
        if t_pos >= duration - 0.5:
            break
        progress = t_pos / duration
        # 渐进建立层次，42–45s（progress 0.72–0.92）温和达峰，最后 0.8s 柔和收落
        arc = math.sin(math.pi * min(1.0, progress / 0.96)) ** 0.75 * (0.45 + 0.55 * min(1.0, progress / 0.78))
        if t_pos > 13.0:
            arc *= max(0.0, (13.9 - t_pos) / 0.9)

        i0 = int(round(t_pos * SR))
        # 每拍落点：极其柔和的闷音毛毡低音脉冲（Muted Piano / Felt Timpani 质感）
        if step % 2 == 0:
            beat_i = step // 2
            f_b = midi_to_hz(bass_seq[min(15, beat_i)])
            p_len = min(n - i0, int(0.38 * SR))
            lt = np.arange(p_len) / SR
            env = (1.0 - np.exp(-lt / 0.014)) * np.exp(-lt / 0.14)
            tone = np.sin(2.0 * math.pi * f_b * lt) * 0.75 + np.sin(2.0 * math.pi * f_b * 2.0 * lt) * 0.15
            accent = 1.0 if (beat_i % 4 == 0) else (0.72 if (beat_i % 2 == 0) else 0.55)
            st[i0 : i0 + p_len] += pan_stereo(tone * env * accent * arc * 0.15, -0.06)

        # 反拍极轻柔 Brushed 空气质感（类似软毛刷拂过哑光鼓面/厚纸面）
        b_len = min(n - i0, int(0.11 * SR))
        lt = np.arange(b_len) / SR
        brush = butter_filter(rng.standard_normal(b_len), "bandpass", (1600.0, 4200.0), order=2)
        b_env = (1.0 - np.exp(-lt / 0.012)) * np.exp(-lt / 0.036)
        b_vel = 0.35 if (step % 2 == 0) else 0.65
        pan = -0.22 if (step % 2 == 0) else 0.22
        st[i0 : i0 + b_len] += pan_stereo(brush * b_env * b_vel * arc * 0.035, pan)

    return fade_edges(st, fade_in_ms=600.0, fade_out_ms=900.0)


def build_minimal_piano_bgm(vo_full: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    """
    合成 60.000s（48kHz stereo）原创 Minimal Felt Piano + Warm Analog Ambient：
    - Act 1 (0–8s): 稀疏通透 Fmaj7 / Cmaj9 毡音独奏钢琴，极温柔留白
    - Act 2 (8–20s): 柔滑沉入暗场 Dm9 -> Bbmaj7 -> Gm9，叠加模拟低通 Sub-Pad 与有机声波呼吸脉冲
    - Act 3 (20–32s): 纸页回暖，钢琴高音区清澈明朗回归，铺垫轻盈丝绒高频弦乐气垫
    - Act 4 (32–46s): 渐进叠入温暖大提琴长音、柔和弦乐和声与克制 Muted/Brushed Pulse，推至 42–45s 情感高点
    - Act 5 (46–60s): 弦乐退潮，51.2s 单架钢琴悠长滚奏 Fmaj9 收束和弦，57.200s 前自然衰减归零，57.2–60.0s 纯净静默！
    """
    rng = np.random.default_rng(20260518)
    piano_bus = np.zeros((TOTAL_SAMPLES, 2), dtype=np.float64)
    ambient_bus = np.zeros((TOTAL_SAMPLES, 2), dtype=np.float64)
    strings_bus = np.zeros((TOTAL_SAMPLES, 2), dtype=np.float64)
    pulse_bus = np.zeros((TOTAL_SAMPLES, 2), dtype=np.float64)

    def add_note(t_sec: float, midi: int, dur: float, vel: float, bright: float = 1.0) -> None:
        # 加入极微弱演奏家人性化微偏（±9ms，确定性种子），消除机械节拍器感
        jitter = rng.uniform(-0.009, 0.009) if t_sec > 0.1 else 0.0
        t0 = max(0.0, t_sec + jitter)
        i0 = int(round(t0 * SR))
        if i0 >= SILENCE_START_SAMPLE:
            return
        max_dur = max(0.25, (SILENCE_START_SEC - 0.15) - t0)
        note_sig = synth_felt_piano_note(midi, min(dur, max_dur), vel, rng, brightness=bright)
        i1 = min(TOTAL_SAMPLES, i0 + len(note_sig))
        piano_bus[i0:i1] += note_sig[: i1 - i0]

    def add_buf(target: np.ndarray, sig: np.ndarray, t_sec: float) -> None:
        i0 = int(round(t_sec * SR))
        if i0 >= TOTAL_SAMPLES:
            return
        i1 = min(TOTAL_SAMPLES, i0 + len(sig))
        target[i0:i1] += sig[: i1 - i0]

    beat = 0.875  # 68.57 BPM（位于 64–72 BPM 核心区间）

    # ------------------------------------------------------------------
    # ACT 1 · 0.0s–8.0s · 暖白纸张与清晨光影（稀疏 Fmaj7 -> Cmaj9 独奏毡音钢琴）
    # ------------------------------------------------------------------
    act1_notes = [
        # Bar 1: Fmaj7 (0.0s – 3.5s) 稀疏而有呼吸感的分解单音
        (0.08, 41, 4.4, 0.50, 0.92),  # F2 温暖低音落地
        (0.14, 53, 3.8, 0.44, 0.92),  # F3
        (0.95, 60, 3.2, 0.48, 0.98),  # C4
        (1.82, 64, 3.0, 0.50, 1.00),  # E4 (大七度，清澄克制)
        (2.70, 69, 2.8, 0.44, 0.96),  # A4
        # Bar 2: Cmaj9 (3.5s – 7.8s)
        (3.60, 48, 4.2, 0.48, 0.92),  # C3
        (3.66, 55, 3.8, 0.40, 0.92),  # G3
        (4.48, 62, 3.2, 0.48, 1.00),  # D4 (九度温暖色彩)
        (5.36, 64, 3.0, 0.46, 0.98),  # E4
        (6.25, 67, 2.8, 0.40, 0.92),  # G4 轻落，留出 6.8–8.0s 呼吸进入暗场
    ]
    for nt in act1_notes:
        add_note(*nt)
    # Act 1 极轻柔远景暖纸空气基底（低至不可察觉却托住钢琴空间）
    add_buf(
        ambient_bus,
        synth_warm_pad_chord([53, 60, 64], 8.4, gain=0.075, cutoff_lo=280.0, cutoff_hi=520.0, rng=rng, fade_in_s=1.8, fade_out_s=1.6),
        0.2,
    )

    # ------------------------------------------------------------------
    # ACT 2 · 8.0s–20.0s · 深色录音棚暗场（Dm9 -> Bbmaj7 -> Gm9/C）
    # ------------------------------------------------------------------
    # 深邃温暖模拟 Low-pass Ambient Sub-Pad
    add_buf(
        ambient_bus,
        synth_warm_pad_chord([38, 50, 57, 60, 64], 4.6, gain=0.28, cutoff_lo=260.0, cutoff_hi=680.0, rng=rng, fade_in_s=0.9, fade_out_s=1.2, lfo_hz=0.20),
        7.95,
    )
    add_buf(
        ambient_bus,
        synth_warm_pad_chord([34, 46, 53, 57, 62], 4.6, gain=0.29, cutoff_lo=280.0, cutoff_hi=740.0, rng=rng, fade_in_s=1.0, fade_out_s=1.2, lfo_hz=0.22),
        12.00,
    )
    add_buf(
        ambient_bus,
        synth_warm_pad_chord([43, 50, 55, 58, 60], 4.5, gain=0.26, cutoff_lo=300.0, cutoff_hi=800.0, rng=rng, fade_in_s=1.0, fade_out_s=1.5, lfo_hz=0.24),
        16.00,
    )
    # 暗场有机声波呼吸脉动
    add_buf(pulse_bus, synth_act2_organic_pulse(12.2, rng), 7.95)

    # Act 2 克制深沉的中低音钢琴点缀（留出丰富频段给旁白与声波质感）
    act2_notes = [
        # Dm9 (8.0–12.0s)
        (8.05, 38, 4.4, 0.52, 0.88),  # D2 深沉落入暗场
        (8.12, 57, 3.6, 0.42, 0.90),  # A3
        (8.95, 60, 3.0, 0.43, 0.92),  # C4
        (9.82, 64, 3.1, 0.44, 0.95),  # E4
        (10.70, 62, 2.8, 0.38, 0.88), # D4
        # Bbmaj7 (12.0–16.0s)
        (12.05, 34, 4.4, 0.50, 0.88), # Bb1 暖暗低音
        (12.12, 53, 3.6, 0.42, 0.90), # F3
        (12.95, 57, 3.0, 0.43, 0.92), # A3
        (13.82, 62, 3.0, 0.45, 0.95), # D4
        (14.70, 65, 2.8, 0.42, 0.94), # F4
        # Gm9 -> C9sus4 (16.0–20.0s) 准备回暖
        (16.05, 43, 4.0, 0.48, 0.90), # G2
        (16.12, 55, 3.4, 0.40, 0.92), # G3
        (16.95, 58, 3.0, 0.42, 0.94), # Bb3
        (17.82, 62, 3.0, 0.44, 0.96), # D4
        (18.70, 60, 2.8, 0.42, 0.98), # C4 温柔过渡回暖白纸面
    ]
    for nt in act2_notes:
        add_note(*nt)

    # ------------------------------------------------------------------
    # ACT 3 · 20.0s–32.0s · 纸墨世界回归（高音钢琴清澈明朗 + 丝绒高频弦乐气垫）
    # ------------------------------------------------------------------
    # 轻盈通透高频弦乐气垫
    add_buf(
        strings_bus,
        synth_velvet_strings_chord([65, 69, 72, 76], 6.4, gain=0.14, rng=rng, fade_in_s=1.5, fade_out_s=1.8),
        20.1,
    )
    add_buf(
        strings_bus,
        synth_velvet_strings_chord([62, 65, 69, 72], 6.4, gain=0.16, rng=rng, fade_in_s=1.4, fade_out_s=1.6),
        25.8,
    )
    # 柔和暖底 Pad 承接
    add_buf(
        ambient_bus,
        synth_warm_pad_chord([41, 53, 60, 65], 6.4, gain=0.14, cutoff_lo=340.0, cutoff_hi=780.0, rng=rng, fade_in_s=1.2, fade_out_s=1.4),
        20.0,
    )
    add_buf(
        ambient_bus,
        synth_warm_pad_chord([46, 53, 60, 62], 6.4, gain=0.15, cutoff_lo=360.0, cutoff_hi=820.0, rng=rng, fade_in_s=1.2, fade_out_s=1.4),
        26.0,
    )

    # Act 3 明朗克制的清澈高音区钢琴分解旋律（Fmaj7 -> C/E -> Dm7 -> Bbmaj7）
    act3_bars = [
        # 20.0s: Fmaj7（清澈回暖第一声高音 A4/C5/E5 绽放纸墨光感）
        (20.02, [(41, 0.45), (53, 0.34), (69, 0.44)]),
        (20.46, [(60, 0.34)]),
        (20.90, [(72, 0.46)]),  # C5 清亮高音
        (21.34, [(64, 0.34)]),
        (21.78, [(76, 0.42)]),  # E5
        (22.22, [(69, 0.36)]),
        (22.65, [(72, 0.40)]),
        # 23.0s: C/E
        (23.08, [(40, 0.42), (55, 0.32), (67, 0.42)]),
        (23.52, [(60, 0.32)]),
        (23.96, [(74, 0.44)]),  # D5
        (24.40, [(64, 0.34)]),
        (24.84, [(72, 0.42)]),  # C5
        (25.28, [(67, 0.34)]),
        # 26.0s: Dm9
        (26.02, [(38, 0.44), (50, 0.34), (69, 0.44)]),
        (26.46, [(57, 0.33)]),
        (26.90, [(72, 0.45)]),  # C5
        (27.34, [(64, 0.34)]),
        (27.78, [(74, 0.43)]),  # D5
        (28.22, [(69, 0.35)]),
        # 29.0s: Bbmaj7 -> C
        (29.02, [(46, 0.44), (53, 0.33), (69, 0.42)]),
        (29.46, [(62, 0.34)]),
        (29.90, [(74, 0.45)]),  # D5
        (30.34, [(65, 0.34)]),
        (30.78, [(72, 0.42)]),  # C5
        (31.22, [(67, 0.36)]),  # G4 顺滑引入 Act 4
    ]
    for t_pos, chord_notes in act3_bars:
        for idx, (m, v) in enumerate(chord_notes):
            add_note(t_pos + idx * 0.025, m, 3.0 if m < 58 else 2.4, v, bright=1.08)

    # ------------------------------------------------------------------
    # ACT 4 · 32.0s–46.0s · 完整学习闭环（大提琴长音 + 柔和弦乐 + Muted Pulse -> 42–45s 情感高点）
    # ------------------------------------------------------------------
    # 1. 温暖大提琴长音线条（Bb2 -> A2 -> G2 -> C3，克制托起情感曲线）
    add_buf(strings_bus, synth_cello_phrase(46, 3.8, gain=0.17, rng=rng, pan=-0.20), 32.0)  # Bb2
    add_buf(strings_bus, synth_cello_phrase(45, 3.8, gain=0.19, rng=rng, pan=-0.18), 35.5)  # A2
    add_buf(strings_bus, synth_cello_phrase(43, 3.4, gain=0.21, rng=rng, pan=-0.16), 39.0)  # G2
    add_buf(strings_bus, synth_cello_phrase(48, 4.2, gain=0.24, rng=rng, pan=-0.14), 42.0)  # C3 (高点支撑)

    # 2. 柔和弦乐群随四段递增，42–45s 达到温暖饱满克制高点
    add_buf(strings_bus, synth_velvet_strings_chord([58, 62, 65, 69], 4.2, gain=0.14, rng=rng, fade_in_s=1.0, fade_out_s=1.2), 32.0)
    add_buf(strings_bus, synth_velvet_strings_chord([57, 60, 64, 69], 4.2, gain=0.16, rng=rng, fade_in_s=1.0, fade_out_s=1.2), 35.5)
    add_buf(strings_bus, synth_velvet_strings_chord([58, 62, 67, 74], 3.8, gain=0.19, rng=rng, fade_in_s=0.9, fade_out_s=1.1), 39.0)
    # 42.0–46.0s 全片克制情感高点（C9sus4 -> Cmaj/F 温暖铺满，46.0s 丝滑退潮）
    add_buf(strings_bus, synth_velvet_strings_chord([60, 65, 67, 72, 76], 4.8, gain=0.23, rng=rng, fade_in_s=0.9, fade_out_s=2.2), 42.0)

    # 3. 模拟低通 Pad 稳固低中频底座
    add_buf(ambient_bus, synth_warm_pad_chord([34, 46, 53, 62], 4.2, gain=0.14, cutoff_lo=340.0, cutoff_hi=820.0, rng=rng, fade_in_s=0.9, fade_out_s=1.2), 32.0)
    add_buf(ambient_bus, synth_warm_pad_chord([33, 45, 53, 60], 4.2, gain=0.15, cutoff_lo=380.0, cutoff_hi=900.0, rng=rng, fade_in_s=0.9, fade_out_s=1.2), 35.5)
    add_buf(ambient_bus, synth_warm_pad_chord([43, 50, 58, 62], 3.8, gain=0.16, cutoff_lo=420.0, cutoff_hi=980.0, rng=rng, fade_in_s=0.9, fade_out_s=1.1), 39.0)
    add_buf(ambient_bus, synth_warm_pad_chord([36, 48, 55, 62, 65], 4.8, gain=0.18, cutoff_lo=480.0, cutoff_hi=1120.0, rng=rng, fade_in_s=0.9, fade_out_s=2.2), 42.0)

    # 4. 克制的 Brushed / Muted Piano Pulse（16 拍 = 14.000s）
    add_buf(pulse_bus, synth_act4_muted_pulse(14.0, rng) * 0.82, 32.0)

    # 5. Act 4 Minimal Piano 流动分解与情感高点旋律（42–45s 温和昂扬但不张扬）
    act4_chords = [
        # (start_s, bass_midi, arp_midis, top_melody, vel_scale)
        (32.0, 46, [53, 58, 62, 69, 62, 58, 65, 62], 74, 0.72),  # Bbmaj7 (4 beats = 3.5s)
        (35.5, 45, [53, 60, 64, 69, 64, 60, 67, 64], 76, 0.76),  # Fmaj7/A
        (39.0, 43, [50, 58, 62, 67, 62, 58, 70, 67], 77, 0.80),  # Gm9
        (42.5, 48, [55, 60, 65, 72, 67, 65, 74, 72], 79, 0.86),  # C9sus4 -> 克制高点 G5/E5
    ]
    for bar_s, bass_m, arps, top_m, vscale in act4_chords:
        add_note(bar_s, bass_m, 3.8, 0.48 * vscale, bright=0.92)
        add_note(bar_s + 0.03, bass_m - 12 if bass_m >= 45 else bass_m, 3.8, 0.34 * vscale, bright=0.80)
        for s_i, m in enumerate(arps):
            t_n = bar_s + s_i * (beat * 0.5)
            if t_n >= 45.85:
                break
            vel = (0.42 if s_i % 2 == 0 else 0.32) * vscale
            add_note(t_n, m, 2.2, vel, bright=1.02)
        # 温和顶部旋律音（每小节第 1、3 拍点睛）
        add_note(bar_s + 0.04, top_m, 3.0, 0.44 * vscale, bright=1.10)
        if bar_s + 2.0 * beat < 45.6:
            add_note(bar_s + 2.0 * beat, top_m - 2, 2.6, 0.40 * vscale, bright=1.05)

    # ------------------------------------------------------------------
    # ACT 5 · 46.0s–60.0s · 声波墨迹融合、品牌定格与收束静默（57.2–60.0s 严格 0.0）
    # ------------------------------------------------------------------
    # 46.0s 弦乐已在上方 42.0+4.8=46.8s 丝滑退潮，这里仅铺极轻柔尾声呼吸气垫到 54.0s
    add_buf(
        ambient_bus,
        synth_warm_pad_chord([41, 53, 60, 64, 67], 8.6, gain=0.13, cutoff_lo=240.0, cutoff_hi=520.0, rng=rng, fade_in_s=1.0, fade_out_s=3.4, lfo_hz=0.14),
        46.0,
    )
    # 46.2s–51.8s 伴随最终旁白的极稀疏温柔单音（自然放慢 ritardando，温柔托住人声收尾）
    act5_sparse = [
        (46.15, 41, 4.6, 0.40, 0.88),  # F2 回归主调
        (46.22, 69, 4.0, 0.42, 0.96),  # A4
        (47.55, 67, 3.4, 0.36, 0.94),  # G4
        (49.00, 64, 3.4, 0.35, 0.92),  # E4
        (50.45, 60, 3.0, 0.34, 0.90),  # C4
        (51.45, 64, 2.6, 0.30, 0.92),  # E4 轻柔引出品牌定格
    ]
    for nt in act5_sparse:
        add_note(*nt)

    # 52.95s（seg5 尾音 52.75s 落定、侧链释放回满之后！）单架温暖毡音钢琴悠长滚奏 Fmaj9 终极收束和弦！
    # （F2 - C3 - G3 - A3 - E4 - G4 - C5 如演奏家双手从容轻落，余韵绵延 4.2s 至 57.15s 优雅散尽）
    final_chord = [
        (52.95, 41, 4.15, 0.44, 0.90),  # F2
        (53.03, 48, 4.08, 0.42, 0.92),  # C3
        (53.11, 55, 4.00, 0.42, 0.94),  # G3 (9th)
        (53.19, 57, 3.92, 0.46, 0.98),  # A3 (3rd)
        (53.28, 64, 3.84, 0.50, 1.02),  # E4 (maj7)
        (53.38, 67, 3.74, 0.44, 1.02),  # G4 (9th)
        (53.49, 72, 3.63, 0.48, 1.05),  # C5 (清澄天光尾音)
    ]
    for nt in final_chord:
        add_note(*nt)

    # ------------------------------------------------------------------
    # 分轨塑形与丝绒音乐厅空间混响
    # ------------------------------------------------------------------
    print("  [BGM] 钢琴琴体 EQ + 音乐厅丝绒卷积混响...")
    # 毡音钢琴琴体 EQ（清理低中频泥泞、温润木质中频、保留丝绸般晶莹泛音与近场空气感）
    piano_bus = butter_filter(piano_bus, "highpass", 55.0, order=2)
    piano_bus = peaking_eq(piano_bus, 145.0, -3.0, q=1.0)
    piano_bus = peaking_eq(piano_bus, 460.0, +1.5, q=1.0)
    piano_bus = peaking_eq(piano_bus, 2200.0, +2.6, q=0.95)
    piano_bus = high_shelf_eq(piano_bus, 4500.0, +3.2, s=0.75)
    piano_bus = butter_filter(piano_bus, "lowpass", 9200.0, order=2)

    # Ambient Pad 与 Pulse 温和去低中浑浊，保持深邃通透绝不掩蔽钢琴
    ambient_bus = butter_filter(ambient_bus, "highpass", 42.0, order=2)
    ambient_bus = peaking_eq(ambient_bus, 150.0, -3.2, q=0.95)
    pulse_bus = peaking_eq(pulse_bus, 140.0, -2.5, q=1.0)

    hall_ir = build_velvet_hall_ir(rt60=2.30, pre_delay_ms=22.0, lpf_hz=4800.0, seed=20260501)
    piano_wet = convolve_reverb(piano_bus, hall_ir, wet=0.38, dry=0.90)

    # 弦乐与大提琴融入同一音乐厅后场（更湿一点形成空间纵深）
    strings_wet = convolve_reverb(strings_bus, hall_ir, wet=0.44, dry=0.80)
    ambient_wet = convolve_reverb(ambient_bus, hall_ir, wet=0.28, dry=0.88)

    # 合并为原始纯配乐母带（以清澄毡音钢琴为核心主角，Ambient 与弦乐温柔托底）
    raw_mix = piano_wet * 1.25 + ambient_wet * 0.72 + strings_wet * 0.92 + pulse_bus * 0.78

    # 全局母带均衡（干净低频、清澈通透中高频、温和自然呼吸）
    raw_mix = butter_filter(raw_mix, "highpass", 34.0, order=2)
    raw_mix = peaking_eq(raw_mix, 140.0, -2.0, q=0.9)
    raw_mix = peaking_eq(raw_mix, 1600.0, +1.5, q=0.9)
    raw_mix = peaking_eq(raw_mix, 3100.0, -0.8, q=1.3)  # 极轻微让出人声唇齿焦段

    # 54.6s -> 57.15s 平滑自然余韵衰减，57.200s -> 60.000s 严格绝对数字静默！
    fade_start = int(round(54.60 * SR))
    fade_end = int(round(57.15 * SR))
    fade_len = fade_end - fade_start
    t_f = np.linspace(0.0, 1.0, fade_len)
    # 缓和指数 × 余弦复合收束曲线，听感极其自然如真钢琴延音消散于空气
    tail_env = (0.5 * (1.0 + np.cos(np.pi * t_f))) ** 1.45
    raw_mix[fade_start:fade_end] *= tail_env[:, None]
    raw_mix[fade_end:] = 0.0

    # 开头 30ms 极柔和淡入防零点跃变
    raw_mix = fade_edges(raw_mix, fade_in_ms=30.0, fade_out_ms=0.0)

    # 目标响度校准（纯配乐控制在约 -17.4 LUFS，温和从容且为旁白+SFX 混音预留充沛余量，峰值 <= -2.2 dBFS）
    bgm_lufs = k_weighted_lufs(raw_mix[: int(56.0 * SR)])
    raw_mix *= db_to_lin(-17.4 - bgm_lufs)
    raw_mix = soft_limit(raw_mix, ceiling_db=-2.25, knee=0.80)
    # 再次严格保证 57.2s-60.0s 绝对为 0.0
    raw_mix[SILENCE_START_SAMPLE:] = 0.0

    # ------------------------------------------------------------------
    # 根据旁白包络做平滑侧链闪避（-4.5 dB）生成主母带版 bgm_minimal_piano.mp3
    # ------------------------------------------------------------------
    print("  [BGM] 计算旁白平滑侧链闪避曲线 (-4.5 dB)...")
    # 前瞻 85ms（人声未出、音乐已优雅礼让），起音 120ms，释放 260ms（确保 52.95s 终极和弦已完全回升饱满！）
    lookahead_n = int(round(0.085 * SR))
    vo_shifted = np.zeros_like(vo_full)
    vo_shifted[:-lookahead_n] = vo_full[lookahead_n:]
    vo_env = smooth_envelope(vo_shifted, attack_ms=120.0, release_ms=260.0)

    # 将人声包络平滑映射至 [0, 1] 激活度
    lo_t = db_to_lin(-38.0)
    hi_t = db_to_lin(-22.0)
    duck_amt = np.clip((vo_env - lo_t) / max(1e-9, hi_t - lo_t), 0.0, 1.0)
    duck_amt = smooth_envelope(duck_amt, attack_ms=95.0, release_ms=240.0)
    duck_amt = np.clip(duck_amt, 0.0, 1.0)

    duck_gain_db = -4.5 * duck_amt
    duck_gain_lin = 10.0 ** (duck_gain_db / 20.0)
    ducked_mix = raw_mix * duck_gain_lin[:, None]
    ducked_mix = soft_limit(ducked_mix, ceiling_db=-2.25, knee=0.84)
    ducked_mix[SILENCE_START_SAMPLE:] = 0.0

    export_mp3(raw_mix, OUT_DIR / "bgm_minimal_piano_raw.mp3", bitrate="256k")
    export_mp3(ducked_mix, OUT_DIR / "bgm_minimal_piano.mp3", bitrate="256k")
    return ducked_mix, raw_mix


# ============================================================================
# 第三部分：真实物理拟音（9 条复制标准化 + 1 条原创琥珀声波脉冲纹理音）
# ============================================================================


def gen_amber_wave_pulse() -> np.ndarray:
    """
    原创「琥珀声波脉冲纹理音」（2.60s, 48kHz stereo），用于 8.0–10.5s 深色录音棚精听引入：
    - 温润 D2 / A2 / E3 / A3 模拟声波共鸣（丝滑膨胀，在 ~0.48s 达到主峰）
    - 温暖带通空气流（380Hz -> 1650Hz 温和扫过）
    - 立体声由中心向两侧缓慢舒展（视觉匹配琥珀声波展开）
    """
    dur = 2.60
    n = int(round(dur * SR))
    t = np.arange(n, dtype=np.float64) / SR
    rng = np.random.default_rng(8802)

    # 主脉冲包络（柔滑 S 曲线起音，峰值在 ~0.46s，随后绵长丝绒衰减）
    env_main = ((t / 0.46) ** 1.8) * np.exp(1.8 * (1.0 - t / 0.46))
    env_main = np.clip(env_main, 0.0, 1.0)

    # 谐波共鸣基底（与 Act 2 Dm9 调性 100% 契合：D2, A2, E3, A3）
    freqs = [(73.42, 0.62, 0.0), (110.00, 0.48, -0.18), (164.81, 0.34, 0.22), (220.00, 0.24, -0.32)]
    tonal = np.zeros((n, 2), dtype=np.float64)
    for f, amp, pan in freqs:
        # 缓慢呼吸颤幅（模拟真实模拟声波波形脉动）
        mod = 1.0 + 0.14 * np.sin(2.0 * math.pi * 2.2 * t) * np.exp(-t / 1.4)
        ph = 2.0 * math.pi * f * t + 0.004 * np.sin(2.0 * math.pi * 0.8 * t)
        w = (np.sin(ph) * 0.82 + np.sin(2.0 * ph) * 0.15) * mod * env_main * amp
        tonal += pan_stereo(w, pan)

    # 细腻琥珀空气扫频纹理（两频段丝滑过渡）
    noise = pink_noise(n, rng)
    n_lo = butter_filter(noise, "bandpass", (280.0, 820.0), order=2)
    n_hi = butter_filter(noise, "bandpass", (680.0, 2100.0), order=2)
    blend = np.sin(math.pi * np.clip(t / 1.4, 0.0, 1.0)) ** 1.5
    air = (n_lo * (1.0 - 0.55 * blend) + n_hi * (0.55 * blend)) * env_main

    # 声波立体声由中间缓缓展开再收拢
    width_l = np.cos(0.45 * np.sin(math.pi * t / dur))
    width_r = np.sin(math.pi * 0.5 - 0.45 * np.sin(math.pi * t / dur))
    air_st = np.stack([air * width_l, air * width_r], axis=1) * 0.36

    # 微弱精致二次波形回响（1.05s 处轻缓呼吸）
    env_echo = np.exp(-((t - 1.08) / 0.26) ** 2) * 0.22
    echo = pan_stereo(np.sin(2.0 * math.pi * 293.66 * t) * env_echo, 0.28)

    dry = tonal + air_st + echo
    hall_ir = build_velvet_hall_ir(rt60=1.35, pre_delay_ms=14.0, lpf_hz=3200.0, seed=8803)
    wet = convolve_reverb(dry, hall_ir, wet=0.38, dry=0.84)
    wet = butter_filter(wet, "highpass", 45.0, order=2)
    wet = fade_edges(wet, fade_in_ms=25.0, fade_out_ms=180.0)
    # 归一化峰值至 -2.5 dBFS（克制精致，绝不刺耳）
    pk = float(np.max(np.abs(wet)))
    if pk > 1e-9:
        wet *= db_to_lin(-2.5) / pk
    return wet


def build_all_sfx() -> dict[str, dict[str, Any]]:
    """复制并标准化 9 条 Mixkit 真实物理拟音 + 合成 amber-wave-pulse.mp3，全部测量 24fps 指标。"""
    OUT_SFX_DIR.mkdir(parents=True, exist_ok=True)
    sfx_manifest: dict[str, dict[str, Any]] = {}

    sfx_roles = {
        "paper-page-turn.mp3": "翻页回暖 / 切入纸墨双栏阅读（Act 3 @ ~20.0s）",
        "paper-slide.mp3": "暖白纸张轻微滑入 / 卡片推入（Act 1 / Act 3）",
        "switch-light.mp3": "录音棚暗场切灯瞬间（Act 2 @ ~8.0s）",
        "pen-write-paper.mp3": "手写写译作答纸面书写声（Act 4 @ ~33.2s）",
        "marker-pen-line.mp3": "四色批注荧光划线声（Act 3 @ ~28.2s）",
        "shimmer-sparkle-sweep.mp3": "声波与墨迹融合微光扫过（Act 5 @ ~46.4s / ~51.0s）",
        "swoosh-slow.mp3": "大幕平滑缓慢镜头推移空气感（转场衔接）",
        "air-woosh-quick.mp3": "轻快浮卡/词典释义/计划抽屉滑出（Act 3 / Act 4）",
        "camera-lens-shutter.mp3": "扫码拍手写答题纸快门瞬态（Act 4 @ ~34.8s）",
        "amber-wave-pulse.mp3": "深色录音棚琥珀声波呼吸脉冲纹理（Act 2 @ ~8.1s–10.5s）",
    }

    for fname in COPIED_SFX_FILES:
        src = SRC_SFX_DIR / fname
        if not src.exists():
            raise FileNotFoundError(f"缺少源 SFX 文件: {src}")
        dst = OUT_SFX_DIR / fname
        pcm = decode_audio_to_f64(src, channels=2)
        # 温和安全限幅：若原素材峰值高于 -1.6 dBFS 则整体缩放至 -1.8 dBFS，保持原始动态不失真
        pk = float(np.max(np.abs(pcm)))
        ceil = db_to_lin(-1.8)
        if pk > ceil:
            pcm *= ceil / pk
        export_mp3(pcm, dst, bitrate="192k")
        m = measure_mp3_metrics(dst, compute_attack=True)
        sfx_manifest[fname] = {
            "file": f"sfx/{fname}",
            "source": "mixkit-free-commercial",
            "usage": sfx_roles[fname],
            **m,
        }

    # 生成原创琥珀声波脉冲纹理音
    print("  [SFX] 合成原创 amber-wave-pulse.mp3...")
    amber_sig = gen_amber_wave_pulse()
    amber_path = OUT_SFX_DIR / "amber-wave-pulse.mp3"
    export_mp3(amber_sig, amber_path, bitrate="192k")
    m_amber = measure_mp3_metrics(amber_path, compute_attack=True)
    sfx_manifest["amber-wave-pulse.mp3"] = {
        "file": "sfx/amber-wave-pulse.mp3",
        "source": "original-dsp-synthesis",
        "usage": sfx_roles["amber-wave-pulse.mp3"],
        **m_amber,
    }
    return sfx_manifest


# ============================================================================
# 第四部分：全面质量验收与预览混音检验
# ============================================================================


def verify_all_assets(
    vo_full: np.ndarray,
    bgm_ducked: np.ndarray,
    bgm_raw: np.ndarray,
) -> dict[str, Any]:
    """严格检验时长、峰值、结尾静默 RMS 以及 VO+BGM 合成混音安全裕度。"""
    bgm_path = OUT_DIR / "bgm_minimal_piano.mp3"
    bgm_raw_path = OUT_DIR / "bgm_minimal_piano_raw.mp3"
    vo_full_path = OUT_DIR / "vo_full.mp3"

    m_bgm = measure_mp3_metrics(bgm_path, compute_attack=False)
    m_bgm_raw = measure_mp3_metrics(bgm_raw_path, compute_attack=False)
    m_vo_full = measure_mp3_metrics(vo_full_path, compute_attack=False)

    # 解码成片 MP3 实测 57.2s–60.0s 真实静默（检验 MP3 编码后无量化底噪！）
    def check_tail_silence(p: Path) -> tuple[float, float]:
        pcm = decode_audio_to_f64(p, channels=2)
        i0 = int(round(57.20 * SR))
        tail = pcm[i0:]
        rms = math.sqrt(float(np.mean(tail**2))) if len(tail) else 0.0
        pk = float(np.max(np.abs(tail))) if len(tail) else 0.0
        return round(lin_to_db(rms), 2), round(lin_to_db(pk), 2)

    bgm_tail_rms, bgm_tail_pk = check_tail_silence(bgm_path)
    raw_tail_rms, raw_tail_pk = check_tail_silence(bgm_raw_path)
    vo_tail_rms, vo_tail_pk = check_tail_silence(vo_full_path)

    # 校验成片 MP3 解码后 VO + BGM (1:1 叠混，无需 Remotion 额外压体积即可听清) 峰值与信噪分离度
    pcm_bgm = decode_audio_to_f64(bgm_path, channels=2)
    pcm_vo = decode_audio_to_f64(vo_full_path, channels=2)
    n_min = min(len(pcm_bgm), len(pcm_vo))
    preview_mix = pcm_bgm[:n_min] * 0.72 + pcm_vo[:n_min] * 1.0
    preview_peak_db = round(lin_to_db(float(np.max(np.abs(preview_mix)))), 2)
    preview_lufs = round(k_weighted_lufs(preview_mix[: int(55.0 * SR)]), 2)

    # 严格断言硬红线
    errors: list[str] = []
    for name, m in [("bgm_minimal_piano.mp3", m_bgm), ("bgm_minimal_piano_raw.mp3", m_bgm_raw), ("vo_full.mp3", m_vo_full)]:
        if abs(m["duration_sec"] - 60.0) > 0.12:
            errors.append(f"{name} 时长异常: {m['duration_sec']}s")
        if m["sample_rate"] != SR or m["channels"] != 2:
            errors.append(f"{name} 规格异常: {m['sample_rate']}Hz/{m['channels']}ch")
        if m["max_volume_db"] is None or m["max_volume_db"] > -1.5:
            errors.append(f"{name} 峰值超标: {m['max_volume_db']} dBFS > -1.5 dBFS")

    if bgm_tail_rms > -70.0:
        errors.append(f"bgm_minimal_piano.mp3 57.2-60.0s 静默检验失败: RMS={bgm_tail_rms} dBFS > -70 dBFS")
    if raw_tail_rms > -70.0:
        errors.append(f"bgm_minimal_piano_raw.mp3 57.2-60.0s 静默检验失败: RMS={raw_tail_rms} dBFS > -70 dBFS")
    if preview_peak_db > -0.5:
        errors.append(f"VO+BGM 预览混音峰值超标: {preview_peak_db} dBFS > -0.5 dBFS")

    if errors:
        raise RuntimeError("音频质量硬标准检验失败:\n  - " + "\n  - ".join(errors))

    return {
        "bgm_minimal_piano": {
            "file": "bgm_minimal_piano.mp3",
            "ducked": True,
            "duck_depth_db": -4.5,
            **m_bgm,
            "lufs_active_0_55s": round(k_weighted_lufs(bgm_ducked[: int(55.0 * SR)]), 2),
            "tail_silence_57_2_to_60_0_rms_db": bgm_tail_rms,
            "tail_silence_57_2_to_60_0_peak_db": bgm_tail_pk,
        },
        "bgm_minimal_piano_raw": {
            "file": "bgm_minimal_piano_raw.mp3",
            "ducked": False,
            **m_bgm_raw,
            "lufs_active_0_55s": round(k_weighted_lufs(bgm_raw[: int(55.0 * SR)]), 2),
            "tail_silence_57_2_to_60_0_rms_db": raw_tail_rms,
            "tail_silence_57_2_to_60_0_peak_db": raw_tail_pk,
        },
        "vo_full": {
            "file": "vo_full.mp3",
            **m_vo_full,
            "lufs_active": round(k_weighted_lufs(vo_full), 2),
            "tail_silence_57_2_to_60_0_rms_db": vo_tail_rms,
            "tail_silence_57_2_to_60_0_peak_db": vo_tail_pk,
        },
        "mix_preview_check": {
            "recommended_remotion_gain": {
                "vo_full": 1.0,
                "bgm_minimal_piano": 0.72,
                "sfx_subtle": 0.35,
            },
            "combined_peak_db": preview_peak_db,
            "combined_lufs_0_55s": preview_lufs,
            "clipping_free": True,
        },
    }


async def async_main() -> None:
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    OUT_SFX_DIR.mkdir(parents=True, exist_ok=True)

    print("1/4 生成 5 段广播级中文旁白（zh-CN-YunyangNeural）与 60s vo_full.mp3...")
    vo_full, seg_records, all_subtitles = await build_all_vo()

    print("2/4 合成 60.000s 原创 Minimal Felt Piano + Warm Analog Ambient 配乐...")
    bgm_ducked, bgm_raw = build_minimal_piano_bgm(vo_full)

    print("3/4 整理 9 条真实物理拟音 + 合成 amber-wave-pulse.mp3...")
    sfx_manifest = build_all_sfx()

    print("4/4 执行 ffprobe / volumedetect / 57.2-60.0s 静默与混音自检...")
    tracks_summary = verify_all_assets(vo_full, bgm_ducked, bgm_raw)

    manifest = {
        "schema_version": "5.0.0",
        "project": "Vox & Ink v0.5.0 Promo Video",
        "fps": FPS,
        "total_duration_sec": TOTAL_SEC,
        "total_frames": TOTAL_FRAMES,
        "sample_rate": SR,
        "channels": 2,
        "music_theory": {
            "style": "Minimal Felt Piano + Warm Analog Ambient (Nils Frahm / Olafur Arnalds inspired)",
            "bpm": 68.57,
            "beat_sec": 0.875,
            "key": "F Major / D Minor",
            "final_chord_sec": 52.95,
            "final_chord_frame": int(round(52.95 * FPS)),
            "silence_window_sec": [57.20, 60.00],
            "silence_window_frames": [int(round(57.20 * FPS)), TOTAL_FRAMES],
        },
        "acts": [
            {"act": 1, "name": "Warm Paper & Philosophy", "start_sec": 0.0, "end_sec": 8.0, "start_frame": 0, "end_frame": 192},
            {"act": 2, "name": "Dark Studio Listening", "start_sec": 8.0, "end_sec": 20.0, "start_frame": 192, "end_frame": 480},
            {"act": 3, "name": "Paper & Ink Reading", "start_sec": 20.0, "end_sec": 32.0, "start_frame": 480, "end_frame": 768},
            {"act": 4, "name": "Complete CET Workbench", "start_sec": 32.0, "end_sec": 46.0, "start_frame": 768, "end_frame": 1104},
            {"act": 5, "name": "Vox & Ink Fusion & Brand", "start_sec": 46.0, "end_sec": 60.0, "start_frame": 1104, "end_frame": 1440},
        ],
        "tracks": tracks_summary,
        "voiceover_segments": seg_records,
        "subtitles": all_subtitles,
        "sfx": sfx_manifest,
        "recommended_sfx_cues": [
            {"at_sec": 0.40, "at_frame": 10, "sfx": "paper-slide.mp3", "gain": 0.24, "note": "暖白纸张微动入场"},
            {"at_sec": 7.92, "at_frame": 190, "sfx": "switch-light.mp3", "gain": 0.36, "note": "切入暗场录音棚灯光切换"},
            {"at_sec": 8.05, "at_frame": 193, "sfx": "amber-wave-pulse.mp3", "gain": 0.38, "note": "琥珀声波脉冲展开"},
            {"at_sec": 19.95, "at_frame": 479, "sfx": "paper-page-turn.mp3", "gain": 0.38, "note": "翻页回归纸墨世界"},
            {"at_sec": 25.40, "at_frame": 610, "sfx": "air-woosh-quick.mp3", "gain": 0.20, "note": "离线词典释义浮卡轻出"},
            {"at_sec": 28.00, "at_frame": 672, "sfx": "marker-pen-line.mp3", "gain": 0.28, "note": "四色批注优雅划线"},
            {"at_sec": 32.00, "at_frame": 768, "sfx": "swoosh-slow.mp3", "gain": 0.22, "note": "平滑推进至写译工作台"},
            {"at_sec": 33.10, "at_frame": 794, "sfx": "pen-write-paper.mp3", "gain": 0.26, "note": "写译与手写批改"},
            {"at_sec": 34.70, "at_frame": 833, "sfx": "camera-lens-shutter.mp3", "gain": 0.30, "note": "手机扫码拍答题纸快门"},
            {"at_sec": 46.30, "at_frame": 1111, "sfx": "shimmer-sparkle-sweep.mp3", "gain": 0.24, "note": "声波与墨迹交汇融合微光"},
        ],
    }

    MANIFEST_PATH.write_text(json.dumps(manifest, indent=2, ensure_ascii=False), encoding="utf-8")
    print(f"\n全部音频资产生成并验收通过！清单已写入: {MANIFEST_PATH}")
    print(
        f"  BGM(ducked): dur={tracks_summary['bgm_minimal_piano']['duration_sec']}s | "
        f"max={tracks_summary['bgm_minimal_piano']['max_volume_db']}dB | "
        f"57.2-60s RMS={tracks_summary['bgm_minimal_piano']['tail_silence_57_2_to_60_0_rms_db']}dB"
    )
    print(
        f"  VO(full):    dur={tracks_summary['vo_full']['duration_sec']}s | "
        f"max={tracks_summary['vo_full']['max_volume_db']}dB | "
        f"LUFS={tracks_summary['vo_full']['lufs_active']}"
    )
    print(
        f"  MixPreview:  peak={tracks_summary['mix_preview_check']['combined_peak_db']}dB | "
        f"LUFS={tracks_summary['mix_preview_check']['combined_lufs_0_55s']}"
    )


if __name__ == "__main__":
    asyncio.run(async_main())
