import React from 'react';
import Price from './Price';
import Stepper from './Stepper';
import { useAppStrings } from '@/os/useAppStrings';
import { strings } from '../res/strings';
import { stringsEn } from '../res/strings.en';
import type { Product } from '../types';
import FoodArtwork from './FoodArtwork';

interface ProductItemProps {
  product: Product;
  qty: number;
  onAdd: () => void;
  onDecrease: () => void;
}

/** 菜品行：合成 emoji 封面 + 名称 + 月售好评 + 价格 + 加购/步进器 */
const ProductItem: React.FC<ProductItemProps> = ({ product, qty, onAdd, onDecrease }) => {
  const s = useAppStrings(strings, stringsEn);

  return (
    <div className="flex gap-3 border-b border-[#181814]/[0.055] px-3 py-3.5 last:border-0">
      <FoodArtwork
        emoji={product.emoji}
        color={product.hot ? '#ffd55d' : '#e9e5dc'}
        className="h-[82px] w-[82px] flex-shrink-0 rounded-[18px]"
        emojiClassName="text-[38px]"
        label={s.shop_food_photo_alt}
      />

      <div className="flex-1 min-w-0 flex flex-col">
        <div className="flex items-center gap-1">
          <span className="truncate text-[14px] font-bold tracking-[-0.01em] text-[#20201c]">{product.name}</span>
          {product.hot && (
            <span className="flex items-center gap-0.5 rounded-full bg-[#fff0d0] px-1.5 py-0.5 text-[9px] font-bold text-[#b66a00]">
              热销
            </span>
          )}
        </div>
        {product.desc && (
          <span className="mt-1 line-clamp-1 text-[10px] leading-4 text-[#8a887f]">{product.desc}</span>
        )}
        <div className="mt-1 flex items-center gap-1.5 text-[10px] text-[#9b998f]">
          <span>
            {s.shop_month_sales}
            {product.monthSales}
          </span>
          <span>·</span>
          <span>
            {s.shop_good_rate}
            {product.goodRate}%
          </span>
        </div>

        <div className="mt-auto flex items-end justify-between pt-1.5">
          <Price value={product.price} size="lg" />
          <Stepper productId={product.id} qty={qty} onDecrease={onDecrease} onIncrease={onAdd} />
        </div>
      </div>
    </div>
  );
};

export default ProductItem;
