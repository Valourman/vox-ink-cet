import { Config } from '@remotion/cli/config';

// 原生 4K 高清输出使用 PNG 帧避免双次 JPEG 压缩损失文字锐度
Config.setVideoImageFormat('png');
Config.setOverwriteOutput(true);
Config.setChromiumOpenGlRenderer('angle');
Config.setConcurrency(4);
