import React from 'react';
import { IcStar, IcClock, IcLocation } from '../res/icons';
import { SHOP_TAG_COLORS } from '../data';
import { useAppStrings } from '@/os/useAppStrings';
import { strings } from '../res/strings';
import { stringsEn } from '../res/strings.en';
import type { Shop } from '../types';
import FoodArtwork from './FoodArtwork';

interface ShopCardProps {
  shop: Shop;
  openProps: React.HTMLAttributes<HTMLButtonElement>;
}

/** 附近商家列表卡片 */
const ShopCard: React.FC<ShopCardProps> = ({ shop, openProps }) => {
  const s = useAppStrings(strings, stringsEn);

  // 主满减文案
  const promoText = shop.promotions.find((p) => p.type === '满减')?.text;

  return (
    <button
      type="button"
      {...openProps}
      className="mt-pressable mt-surface mx-4 mb-3 block w-[calc(100%_-_2rem)] rounded-[22px] p-3 text-left"
    >
      <div className="flex gap-3">
        <FoodArtwork
          emoji={shop.emoji}
          color={shop.coverColor}
          className="h-[86px] w-[86px] flex-shrink-0 rounded-[18px]"
          emojiClassName="text-[42px]"
          label={shop.name}
        />

        <div className="flex-1 min-w-0">
          {/* 商家名 + 标签 */}
          <div className="flex items-center gap-1.5 pt-0.5">
            <span className="truncate text-[15px] font-black tracking-[-0.02em] text-[#1c1c18]">{shop.name}</span>
            {shop.tags.includes('品牌') && (
              <span className="rounded-full bg-[#2f2f2a] px-1.5 py-0.5 text-[8px] font-bold text-white">品牌</span>
            )}
          </div>

          {/* 评分 月售 起送 配送 时间 距离 */}
          <div className="mt-1.5 flex items-center gap-1.5 text-[10px] text-[#77766f]">
            <span className="flex items-center gap-0.5 font-bold text-[#df4d2c]">
              <IcStar size={11} className="fill-[#f6bd1b] text-[#f6bd1b]" />
              {shop.rating}
            </span>
            <span>·</span>
            <span>
              {s.shop_month_sales}
              {shop.monthSales}
            </span>
            <span>·</span>
            <span>
              {s.shop_min_order}¥{shop.minOrder}
            </span>
          </div>

          <div className="mt-1 flex items-center gap-1.5 text-[10px] text-[#77766f]">
            <span className="flex items-center gap-0.5">
              <IcClock size={11} />
              {shop.deliveryTime}
              {s.shop_delivery_time}
            </span>
            <span>·</span>
            <span>
              {s.shop_delivery_fee}¥{shop.deliveryFee}
            </span>
            <span>·</span>
            <span className="flex items-center gap-0.5">
              <IcLocation size={11} />
              {shop.distance}
              {s.shop_distance_km}
            </span>
          </div>

          {/* 标签条 */}
          {shop.tags.length > 0 && (
            <div className="mt-2 flex items-center gap-1 overflow-hidden">
              {shop.tags.slice(0, 2).map((t) => (
                <span
                  key={t}
                  className="whitespace-nowrap rounded-full border px-1.5 py-0.5 text-[8px] font-semibold"
                  style={{
                    color: SHOP_TAG_COLORS[t] ?? '#9B9B9B',
                    borderColor: (SHOP_TAG_COLORS[t] ?? '#9B9B9B') + '55',
                  }}
                >
                  {t}
                </span>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* 满减条 */}
      {promoText && (
        <div className="mt-3 flex items-center gap-2 border-t border-[#181814]/[0.055] pt-2.5 text-[10px]">
          <span className="rounded-md bg-[#ffebe4] px-1.5 py-0.5 font-bold text-[#e54c2d]">减</span>
          <span className="truncate font-medium text-[#a34a36]">{promoText}</span>
        </div>
      )}
    </button>
  );
};

export default ShopCard;
