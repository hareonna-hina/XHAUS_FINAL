import React from 'react';
import { MEITUAN_LITE_CONFIG } from '../data';

/** 优惠横幅（合成色块 + emoji，无真实图片） */
const BannerStrip: React.FC = () => {
  const banners = MEITUAN_LITE_CONFIG.banners;
  return (
    <div className="px-4 pt-3">
      <div className="no-scrollbar flex snap-x gap-2.5 overflow-x-auto pb-1">
        {banners.map((b) => (
          <div
            key={b.id}
            className="relative flex h-[78px] w-[252px] flex-shrink-0 snap-start items-center gap-3 overflow-hidden rounded-[20px] px-4 text-white shadow-[0_12px_28px_rgba(30,26,15,0.09)]"
            style={{ background: `linear-gradient(125deg, ${b.color} 0%, color-mix(in srgb, ${b.color} 72%, #151512) 100%)` }}
          >
            <span className="absolute -right-4 -top-7 h-20 w-20 rounded-full bg-white/10" />
            <span className="relative text-[32px] drop-shadow-md">{b.emoji}</span>
            <div className="relative flex min-w-0 flex-col">
              <span className="truncate text-[14px] font-bold tracking-[-0.01em]">{b.title}</span>
              <span className="mt-0.5 text-[10px] font-medium text-white/75">{b.subtitle}</span>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
};

export default BannerStrip;
