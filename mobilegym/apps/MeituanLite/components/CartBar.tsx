import React from 'react';
import { IcCart } from '../res/icons';
import {
  useMeituanLiteStore,
  selectCartCount,
  selectCartSubtotal,
  computeDeliveryFee,
  computeDiscount,
} from '../state';
import { useAppStrings } from '@/os/useAppStrings';
import { strings } from '../res/strings';
import { stringsEn } from '../res/strings.en';
import { useMeituanLiteGestures } from '../hooks/useMeituanLiteGestures';
import { formatPrice } from './Price';
import type { Shop } from '../types';

interface CartBarProps {
  shop: Shop;
}

/** 商家详情底部购物车栏：购物车图标 + 起送/去结算 */
const CartBar: React.FC<CartBarProps> = ({ shop }) => {
  const s = useAppStrings(strings, stringsEn);
  const { bindTap } = useMeituanLiteGestures();
  const count = useMeituanLiteStore(selectCartCount);
  const subtotal = useMeituanLiteStore(selectCartSubtotal);
  const cartShopId = useMeituanLiteStore((st) => st.cartShopId);

  const belongsHere = cartShopId === shop.id;
  const effectiveCount = belongsHere ? count : 0;
  const effectiveSubtotal = belongsHere ? subtotal : 0;

  const diff = Math.max(0, shop.minOrder - effectiveSubtotal);
  const canCheckout = effectiveCount > 0 && diff === 0;
  const deliveryFee = computeDeliveryFee(shop, effectiveSubtotal);
  const discount = computeDiscount(shop.promotions, effectiveSubtotal);
  // 实付用于按钮旁的小提示（不展示，避免过度）；此处仅用 subtotal 判断
  void deliveryFee;
  void discount;

  const cartBinding = effectiveCount > 0
    ? bindTap<HTMLButtonElement>('shop.cart.open', { params: { shopId: shop.id } })
    : {};
  const checkoutBinding = canCheckout
    ? bindTap<HTMLButtonElement>('cart.checkout')
    : {};

  return (
    <div className="flex-shrink-0 bg-[#181814] px-3 py-2 text-white shadow-[0_-10px_30px_rgba(24,24,20,0.12)]">
      <div className="flex min-h-[52px] items-center">
      {/* 购物车图标 */}
      <button
        type="button"
        {...cartBinding}
        className="mt-pressable relative flex h-12 w-12 flex-shrink-0 items-center justify-center rounded-[17px] bg-white/[0.09]"
      >
        <IcCart
          size={26}
          className={effectiveCount > 0 ? 'text-[#FFC300]' : 'text-gray-500'}
        />
        {effectiveCount > 0 && (
          <span className="absolute -top-0.5 -right-0.5 min-w-[18px] h-[18px] px-1 rounded-full bg-[#FF5339] text-white text-[10px] font-bold flex items-center justify-center">
            {effectiveCount}
          </span>
        )}
      </button>

      {/* 中间价格/提示 */}
      <div className="ml-3 flex min-w-0 flex-1 flex-col justify-center">
        {effectiveCount > 0 ? (
          <>
            <span className="text-[17px] font-black leading-tight tracking-[-0.02em]">¥{formatPrice(effectiveSubtotal)}</span>
            {diff > 0 ? (
              <span className="mt-0.5 text-[10px] leading-tight text-white/45">
                {s.cart_diff_to_min.replace('{0}', formatPrice(diff))}
              </span>
            ) : (
              <span className="mt-0.5 text-[10px] leading-tight text-white/45">
                {s.cart_delivery}¥{shop.deliveryFee}
              </span>
            )}
          </>
        ) : (
          <span className="text-[11px] font-medium text-white/45">
            {s.cart_diff_to_min.replace('{0}', String(shop.minOrder))}
          </span>
        )}
      </div>

      {/* 右侧按钮 */}
      <button
        type="button"
        {...checkoutBinding}
        disabled={!canCheckout}
        className={`mt-pressable flex h-11 min-w-[104px] items-center justify-center rounded-[15px] px-4 text-[13px] font-black ${
          canCheckout ? 'bg-[#ffd22f] text-[#181814]' : 'bg-white/[0.08] text-white/35'
        }`}
      >
        {canCheckout ? s.cart_go_checkout : s.cart_diff_to_min.replace('{0}', formatPrice(diff))}
      </button>
      </div>
    </div>
  );
};

export default CartBar;
