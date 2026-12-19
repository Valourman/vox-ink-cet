# 宣传片音频授权与来源记录（Vox & Ink v0.5.0 · 60s 极简版）

本文档记录「声墨四六级 · Vox & Ink v0.5.0」60 秒宣传片全部音频资产的来源、授权与制作说明。全部素材均由 `promo-video/scripts/build-audio-v5.py` 统一制作/母带化，规格统一为 **48 kHz / Stereo**。

## 1. 原创配乐（BGM）

由本项目自研物理声学建模引擎（`promo-video/scripts/build-audio-v5.py`，基于 NumPy / SciPy 纯数学物理建模）原创合成，无第三方版权限制。

| 文件 | 风格与规格 | 说明 |
|---|---|---|
| `bgm_minimal_piano.mp3` | Minimal Felt Piano + Warm Analog Ambient · 66 BPM · F Major / D Minor · 60.000s (48kHz Stereo) | 母带交付版：根据 5 段旁白包络做平滑侧链闪避（-4.5 dB），57.2s–60.0s 保留纯净静默 |
| `bgm_minimal_piano_raw.mp3` | Minimal Felt Piano + Warm Analog Ambient · 66 BPM · F Major / D Minor · 60.000s (48kHz Stereo) | 无侧链闪避纯配乐参考版，57.2s–60.0s 保留纯净静默 |

## 2. 中文旁白（VO）

使用 Microsoft Edge Neural TTS（`zh-CN-YunyangNeural`，沉稳知性男声，音调 `-2Hz`）生成原始干声，并经 `build-audio-v5.py` 广播级人声母带链处理（80Hz 高通、200Hz 温暖增益、3.2kHz 清晰度、7kHz 轻柔去齿音、温和动态控制、微弱小房间早反射、约 -16 LUFS 响度对齐）。

| 文件 | 对应幕次 | 时间窗 |
|---|---|---|
| `vo_seg1.mp3` | Act 1 · 暖白纸张与品牌理念 | 0.0s–8.0s |
| `vo_seg2.mp3` | Act 2 · 深色录音棚与听力精听 | 8.0s–20.0s |
| `vo_seg3.mp3` | Act 3 · 纸墨世界与双栏阅读 | 20.0s–32.0s |
| `vo_seg4.mp3` | Act 4 · 写译词书模考与数据闭环 | 32.0s–46.0s |
| `vo_seg5.mp3` | Act 5 · 声波墨迹融合与品牌定格 | 46.0s–60.0s |
| `vo_full.mp3` | 完整 60.000s 旁白总轨 | 0.0s–60.0s（含精确时间戳拼合） |

## 3. 真实物理拟音与氛围纹理（SFX）

前 9 条物理拟音源自 [Mixkit Sound Effects Free License](https://mixkit.co/license/#sfxFree)（免费免署名可商用，经本工程统一重采样/归一化为 48kHz Stereo）；第 10 条为本项目原创物理声学合成。

| 文件 | 原名 / 描述 | 来源 / 授权 |
|---|---|---|
| `sfx/paper-page-turn.mp3` | Page turn single（单页翻书） | Mixkit Free License · https://assets.mixkit.co/active_storage/sfx/1104/1104-preview.mp3 |
| `sfx/paper-slide.mp3` | Paper slide（纸张轻滑） | Mixkit Free License · https://assets.mixkit.co/active_storage/sfx/1530/1530-preview.mp3 |
| `sfx/switch-light.mp3` | Light switch sound（暗场灯光切换） | Mixkit Free License · https://assets.mixkit.co/active_storage/sfx/2579/2579-preview.mp3 |
| `sfx/pen-write-paper.mp3` | Writing with a pen on paper（纸面书写作答） | Mixkit Free License · https://assets.mixkit.co/active_storage/sfx/2367/2367-preview.mp3 |
| `sfx/marker-pen-line.mp3` | Pen marker line（荧光/四色批注划线） | Mixkit Free License · https://assets.mixkit.co/active_storage/sfx/2998/2998-preview.mp3 |
| `sfx/shimmer-sparkle-sweep.mp3` | Sweeping sparkle presentation intro（声波墨迹交汇微光） | Mixkit Free License · https://assets.mixkit.co/active_storage/sfx/2633/2633-preview.mp3 |
| `sfx/swoosh-slow.mp3` | Slow sweeping swoosh（缓慢镜移空气感） | Mixkit Free License · https://assets.mixkit.co/active_storage/sfx/163/163-preview.mp3 |
| `sfx/air-woosh-quick.mp3` | Quick air woosh（轻快卡片切入） | Mixkit Free License · https://assets.mixkit.co/active_storage/sfx/2605/2605-preview.mp3 |
| `sfx/camera-lens-shutter.mp3` | Camera lens shutter（拍照扫码批改快门） | Mixkit Free License · https://assets.mixkit.co/active_storage/sfx/1433/1433-preview.mp3 |
| `sfx/amber-wave-pulse.mp3` | 琥珀声波脉冲纹理音（8–10.5s 精听暗场专属） | 本项目原创物理声学建模（`build-audio-v5.py`） |
