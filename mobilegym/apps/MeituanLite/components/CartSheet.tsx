import React from 'react';
import {
  useMeituanLiteStore,
  selectCartLines,
  selectCartSubtotal,
  computeDeliveryFee,
  computeDiscount,
  computePackingFee,
} from '../state';
import { useAppStrings } from '@/os/useAppStrings';
import { strings } from '../res/strings';
import { stringsEn } from '../res/strings.en';
import { useMeituanLiteGestures } from '../hooks/useMeituanLiteGestures';
import Price, { formatPrice } from './Price';
import Stepper from './Stepper';
import type { Shop } from '../types';

interface CartSheetProps {
  shop: Shop;
}

/** 购物车弹层：列表 + 增减 + 清空 + 费用明细 */
const CartSheet: React.FC<CartSheetProps> = ({ shop }) => {
  const s = useAppStrings(strings, stringsEn);
  const { bindBack, bindTap } = useMeituanLiteGestures();
  const lines = useMeituanLiteStore(selectCartLines);
  const subtotal = useMeituanLiteStore(selectCartSubtotal);
  const changeQty = useMeituanLiteStore((st) => st.changeQty);
  const clearCart = useMeituanLiteStore((st) => st.clearCart);

  const deliveryFee = computeDeliveryFee(shop, subtotal);
  const packingFee = computePackingFee(lines);
  const discount = computeDiscount(shop.promotions, subtotal);

  return (
    <>
      {/* 遮罩：点击 back() 关闭 */}
      <button
        type="button"
        aria-label={s.cancel}
        {...bindBack<HTMLButtonElement>()}
        className="mt-sheet-backdrop absolute inset-0 z-30 bg-black/55"
      />

      {/* 弹层主体 */}
      <div className="mt-sheet absolute bottom-0 left-0 right-0 z-40 flex max-h-[68%] flex-col rounded-t-[28px] bg-[#f5f4f0] shadow-[0_-24px_60px_rgba(0,0,0,0.18)]">
        <div className="mx-auto mt-2 h-1 w-9 rounded-full bg-[#181814]/15" />
        {/* 头部 */}
        <div className="flex items-center justify-between px-4 pb-3 pt-2.5">
          <div>
            <span className="block text-[15px] font-black text-[#181814]">{s.cart_title}</span>
            <span className="text-[10px] text-[#817f76]">{lines.length} {s.cart_item_count}</span>
          </div>
          <button
            type="button"
            {...bindTap<HTMLButtonElement>(
              { kind: 'action', id: 'cart.clear.submit' },
              { onTrigger: clearCart },
            )}
            className="mt-pressable rounded-full bg-white px-3 py-1.5 text-[10px] font-semibold text-[#77766f]"
          >
            <span>{s.cart_clear}</span>
          </button>
        </div>

        {/* 商品列表 */}
        <div className="mx-3 flex-1 overflow-y-auto rounded-[20px] bg-white">
          {lines.length === 0 ? (
            <div className="py-12 text-center text-sm text-gray-400">{s.cart_empty}</div>
          ) : (
            lines.map((l) => (
              <div
                key={l.productId}
                className="flex items-center gap-3 border-b border-[#181814]/[0.055] px-3 py-3 last:border-0"
              >
                <span className="flex h-11 w-11 items-center justify-center rounded-[14px] bg-[#f2efe7] text-2xl">
                  {l.emoji}
                </span>
                <div className="flex-1 min-w-0">
                  <div className="text-sm text-gray-800 truncate">{l.name}</div>
                  <Price value={l.price} size="sm" />
                </div>
                <Stepper
                  productId={l.productId}
                  qty={l.qty}
                  onDecrease={() => changeQty(l.productId, -1)}
                  onIncrease={() => changeQty(l.productId, 1)}
                  size="sm"
                  actionScope="cart"
                />
              </div>
            ))
          )}
        </div>

        {/* 费用明细 */}
        {lines.length > 0 && (
          <div className="mx-3 mb-3 mt-2 space-y-1 rounded-[20px] bg-white px-4 py-3 text-[11px] text-[#77766f]">
            <div className="pb-1 text-[12px] font-bold text-[#181814]">{s.cart_price_detail}</div>
            <div className="flex justify-between">
              <span>{s.cart_subtotal}</span>
              <span>¥{formatPrice(subtotal)}</span>
            </div>
            <div className="flex justify-between">
              <span>{s.cart_packing}</span>
              <span>¥{formatPrice(packingFee)}</span>
            </div>
            <div className="flex justify-between">
              <span>{s.cart_delivery}</span>
              <span>{deliveryFee === 0 ? s.free : `¥${formatPrice(deliveryFee)}`}</span>
            </div>
            {discount > 0 && (
              <div className="flex justify-between text-[#FF5339]">
                <span>{s.cart_discount}</span>
                <span>-¥{formatPrice(discount)}</span>
              </div>
            )}
          </div>
        )}
      </div>
    </>
  );
};

export default CartSheet;
