import './fonts.css';
import React, { useEffect } from 'react';
import { Composition } from 'remotion';
import { ensureFontsLoaded } from './lib/loadFonts';
import { FPS, HEIGHT, TOTAL_FRAMES, WIDTH } from './timeline';
import { VoxInkPromo4K, VoxInkPromoSchema } from './VoxInkPromo4K';

export const Root: React.FC = () => {
  useEffect(() => {
    void ensureFontsLoaded();
  }, []);

  return (
    <Composition
      id="VoxInkPromo4K"
      component={VoxInkPromo4K}
      schema={VoxInkPromoSchema}
      defaultProps={{
        bgm: true,
        subtitles: true,
        audioEnabled: true,
      }}
      durationInFrames={TOTAL_FRAMES}
      fps={FPS}
      width={WIDTH}
      height={HEIGHT}
    />
  );
};
