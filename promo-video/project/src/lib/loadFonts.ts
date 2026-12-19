import { continueRender, delayRender, staticFile } from 'remotion';

type FontSpec = {
  family: string;
  file: string;
  format: 'woff2' | 'truetype';
  weight: string;
  style: 'normal' | 'italic';
};

const FONT_SPECS: readonly FontSpec[] = [
  {
    family: 'Instrument Serif',
    file: 'fonts/instrument-serif-latin-400-normal.woff2',
    format: 'woff2',
    weight: '400',
    style: 'normal',
  },
  {
    family: 'Instrument Serif',
    file: 'fonts/instrument-serif-latin-400-italic.woff2',
    format: 'woff2',
    weight: '400',
    style: 'italic',
  },
  {
    family: 'Newsreader',
    file: 'fonts/newsreader-latin-400-normal.woff2',
    format: 'woff2',
    weight: '400',
    style: 'normal',
  },
  {
    family: 'Newsreader',
    file: 'fonts/newsreader-latin-400-italic.woff2',
    format: 'woff2',
    weight: '400',
    style: 'italic',
  },
  {
    family: 'Newsreader',
    file: 'fonts/newsreader-latin-600-normal.woff2',
    format: 'woff2',
    weight: '600',
    style: 'normal',
  },
  {
    family: 'Plus Jakarta Sans',
    file: 'fonts/plus-jakarta-sans-latin-wght-normal.woff2',
    format: 'woff2',
    weight: '200 800',
    style: 'normal',
  },
  {
    family: 'Plus Jakarta Sans',
    file: 'fonts/plus-jakarta-sans-latin-wght-italic.woff2',
    format: 'woff2',
    weight: '200 800',
    style: 'italic',
  },
  {
    family: 'JetBrains Mono',
    file: 'fonts/jetbrains-mono-latin-wght-normal.woff2',
    format: 'woff2',
    weight: '100 800',
    style: 'normal',
  },
  {
    family: 'Noto Serif SC',
    file: 'fonts/NotoSerifSC-VF.ttf',
    format: 'truetype',
    weight: '200 900',
    style: 'normal',
  },
  {
    family: 'Noto Sans SC',
    file: 'fonts/NotoSansSC-VF.ttf',
    format: 'truetype',
    weight: '100 900',
    style: 'normal',
  },
];

let fontsLoadedPromise: Promise<void> | null = null;

/**
 * 通过 FontFace API + staticFile('fonts/...') 在 delayRender 门控内加载全部 10 款离线字体。
 * 单例化 Promise 确保只执行一次，零远程网络依赖，避免渲染首帧字形闪烁。
 */
export const ensureFontsLoaded = (): Promise<void> => {
  if (fontsLoadedPromise) {
    return fontsLoadedPromise;
  }

  if (
    typeof window === 'undefined' ||
    typeof FontFace === 'undefined' ||
    typeof document === 'undefined'
  ) {
    fontsLoadedPromise = Promise.resolve();
    return fontsLoadedPromise;
  }

  const handle = delayRender('Loading Vox & Ink v0.5.0 offline fonts');

  fontsLoadedPromise = (async () => {
    try {
      await Promise.all(
        FONT_SPECS.map(async (spec) => {
          try {
            const url = staticFile(spec.file);
            const face = new FontFace(spec.family, `url(${url}) format('${spec.format}')`, {
              weight: spec.weight,
              style: spec.style,
              display: 'swap',
            });
            const loaded = await face.load();
            document.fonts.add(loaded);
          } catch (fontErr) {
            console.warn(`[loadFonts] Failed to load ${spec.file}:`, fontErr);
          }
        }),
      );
      await document.fonts.ready;
    } catch (err) {
      console.warn('[loadFonts] Font loading warning:', err);
    } finally {
      continueRender(handle);
    }
  })();

  return fontsLoadedPromise;
};
