import React, { useState } from 'react';
import { IcChevronRight, IcClock, IcLocation, IcNavBack, IcShield } from '../res/icons';
import { SHOP_BY_ID } from '../data';
import {
  computeDeliveryFee,
  computeDiscount,
  computePackingFee,
  selectAddress,
  selectCartLines,
  useMeituanLiteStore,
} from '../state';
import { useAppStrings } from '@/os/useAppStrings';
import { strings } from '../res/strings';
import { stringsEn } from '../res/strings.en';
import { useMeituanLiteGestures } from '../hooks/useMeituanLiteGestures';
import { formatPrice } from '../components/Price';
import FoodArtwork from '../components/FoodArtwork';
import type { OrderItem, SubmitOrderInput } from '../types';

const CheckoutPage: React.FC = () => {
  const s = useAppStrings(strings, stringsEn);
  const { bindBack, bindTap, go } = useMeituanLiteGestures();
  const lines = useMeituanLiteStore(selectCartLines);
  const cartShopId = useMeituanLiteStore((state) => state.cartShopId);
  const address = useMeituanLiteStore(selectAddress);
  const submitOrder = useMeituanLiteStore((state) => state.submitOrder);
  const shop = cartShopId ? SHOP_BY_ID[cartShopId] : undefined;
  const [remark, setRemark] = useState('');
  const [utensils, setUtensils] = useState(0);

  const items: OrderItem[] = lines.map((line) => ({
    productId: line.productId,
    name: line.name,
    price: line.price,
    qty: line.qty,
    packingFee: line.packingFee,
  }));
  const subtotal = items.reduce((sum, item) => sum + item.price * item.qty, 0);
  const packingFee = computePackingFee(lines);
  const deliveryFee = shop ? computeDeliveryFee(shop, subtotal) : 0;
  const discount = shop ? computeDiscount(shop.promotions, subtotal) : 0;
  const totalPayable = Math.max(0, subtotal + deliveryFee + packingFee - discount);

  const handleSubmit = () => {
    if (!shop || items.length === 0) return;
    const input: SubmitOrderInput = {
      shopId: shop.id,
      shopName: shop.name,
      shopEmoji: shop.emoji,
      items,
      subtotal,
      deliveryFee,
      packingFee,
      discount,
      totalPayable,
      addressId: address.id,
      addressDetail: address.detail,
      contact: address.contact,
      phone: address.phone,
      remark,
      utensils,
      etaText: `${shop.deliveryTime}${s.shop_delivery_time}内送达`,
    };
    const orderId = submitOrder(input);
    go('checkout.toPayment', { orderId });
  };

  if (!shop || items.length === 0) {
    return (
      <div className="flex h-full flex-col bg-[#f5f4f0]" data-status-bar-foreground="dark">
        <div className="px-4 pb-3 pt-10"><button type="button" {...bindBack<HTMLButtonElement>()} className="mt-pressable flex h-10 w-10 items-center justify-center rounded-xl bg-white"><IcNavBack size={20} /></button></div>
        <div className="flex flex-1 items-center justify-center text-[#99978e]">{s.cart_empty}</div>
      </div>
    );
  }

  return (
    <div className="flex h-full flex-col bg-[#f5f4f0]" data-status-bar-foreground="dark">
      <header className="flex flex-shrink-0 items-center bg-[#ffd22f] px-3 pb-4 pt-10">
        <button type="button" {...bindBack<HTMLButtonElement>()} className="mt-pressable flex h-10 w-10 items-center justify-center rounded-xl"><IcNavBack size={20} /></button>
        <div className="flex-1 text-center">
          <h1 className="text-[16px] font-black tracking-[-0.03em]">{s.checkout_title}</h1>
          <p className="mt-0.5 text-[8px] font-bold tracking-[0.13em] text-[#181814]/50">REVIEW · CONFIRM</p>
        </div>
        <span className="w-10" />
      </header>

      <main className="flex-1 overflow-y-auto px-3 pb-3" data-scroll-container="main" data-scroll-direction="vertical">
        <section className="mt-surface mt-3 rounded-[22px] p-4">
          <div className="flex items-start gap-3">
            <span className="flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-[14px] bg-[#fff4c5] text-[#be8800]"><IcLocation size={19} /></span>
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2">
                <span className="text-[14px] font-black text-[#181814]">{address.contact}</span>
                <span className="text-[10px] text-[#77766f]">{address.phone}</span>
                <span className="rounded-full bg-[#181814] px-1.5 py-0.5 text-[8px] font-bold text-white">{address.tag}</span>
              </div>
              <p className="mt-1 text-[11px] leading-4 text-[#77766f]">{address.detail}</p>
            </div>
            <IcChevronRight size={16} className="mt-1 text-[#aaa89f]" />
          </div>
          <div className="mt-4 flex items-center gap-3 rounded-[16px] bg-[#f4f3ed] px-3 py-2.5">
            <IcClock size={17} className="text-[#1e9f69]" />
            <div className="flex-1">
              <span className="block text-[11px] font-bold text-[#181814]">{s.checkout_delivery_window.replace('{0}', String(shop.deliveryTime))}</span>
              <span className="text-[9px] text-[#88867d]">{s.checkout_delivery_service}</span>
            </div>
            <span className="rounded-full bg-[#e2f3ea] px-2 py-1 text-[8px] font-bold text-[#1e845b]">{s.checkout_asap}</span>
          </div>
        </section>

        <section className="mt-surface mt-3 rounded-[22px] p-4">
          <div className="mb-3 flex items-center gap-2.5">
            <FoodArtwork emoji={shop.emoji} color={shop.coverColor} className="h-10 w-10 rounded-[13px]" emojiClassName="text-xl" label={shop.name} />
            <div className="min-w-0 flex-1"><h2 className="truncate text-[13px] font-black">{shop.name}</h2><span className="text-[8px] font-bold tracking-[0.12em] text-[#aaa89f]">ORDER SUMMARY</span></div>
          </div>
          {items.map((item) => (
            <div key={item.productId} className="flex items-center justify-between border-t border-[#181814]/[0.055] py-2.5 first:border-0">
              <div className="min-w-0 flex-1"><span className="block truncate text-[12px] font-medium text-[#4c4b45]">{item.name}</span><span className="text-[9px] text-[#aaa89f]">× {item.qty}</span></div>
              <span className="text-[12px] font-bold text-[#181814]">¥{formatPrice(item.price * item.qty)}</span>
            </div>
          ))}
        </section>

        <section className="mt-surface mt-3 rounded-[22px] px-4 py-2">
          <label className="flex min-h-12 items-center border-b border-[#181814]/[0.055]">
            <span className="text-[12px] font-bold text-[#4c4b45]">{s.checkout_remark}</span>
            <input
              value={remark}
              onChange={(event) => setRemark(event.target.value)}
              placeholder={s.checkout_remark_placeholder}
              className="min-w-0 flex-1 bg-transparent px-3 text-right text-[11px] text-[#181814] outline-none placeholder:text-[#aaa89f]"
              {...bindTap<HTMLInputElement>({ kind: 'action', id: 'checkout.remark.input' }, { params: { value: remark }, onTrigger: () => undefined })}
            />
          </label>
          <div className="py-3">
            <span className="text-[12px] font-bold text-[#4c4b45]">{s.checkout_utensils}</span>
            <div className="mt-2 grid grid-cols-4 gap-1.5">
              {[0, 1, 2, 3].map((count) => (
                <button
                  key={count}
                  type="button"
                  {...bindTap<HTMLButtonElement>(
                    { kind: 'action', id: 'checkout.utensils.select.count' },
                    { params: { count }, onTrigger: () => setUtensils(count) },
                  )}
                  className={`mt-pressable rounded-xl border py-2 text-[9px] font-bold ${utensils === count ? 'border-[#181814] bg-[#181814] text-[#ffd22f]' : 'border-[#181814]/[0.08] bg-white text-[#77766f]'}`}
                >
                  {count === 0 ? s.checkout_utensils_none : s.checkout_utensils_n.replace('{0}', String(count))}
                </button>
              ))}
            </div>
          </div>
        </section>

        <section className="mt-surface mt-3 space-y-2 rounded-[22px] p-4 text-[11px] text-[#77766f]">
          <PriceRow label={s.cart_subtotal} value={`¥${formatPrice(subtotal)}`} />
          <PriceRow label={s.cart_packing} value={`¥${formatPrice(packingFee)}`} />
          <PriceRow label={s.cart_delivery} value={deliveryFee === 0 ? s.free : `¥${formatPrice(deliveryFee)}`} />
          {discount > 0 && <PriceRow label={s.cart_discount} value={`-¥${formatPrice(discount)}`} accent />}
          <div className="flex items-center gap-2 border-t border-[#181814]/[0.055] pt-3 text-[9px] text-[#8d8b82]"><IcShield size={13} className="text-[#1e9f69]" />{s.checkout_demo_notice}</div>
        </section>
      </main>

      <footer className="flex flex-shrink-0 items-center gap-3 border-t border-[#181814]/[0.06] bg-[#fffefa] px-4 py-2.5">
        <div className="min-w-0 flex-1"><span className="text-[9px] font-medium text-[#88867d]">{s.checkout_payable}</span><div className="text-[21px] font-black tracking-[-0.04em] text-[#ed4d2c]">¥{formatPrice(totalPayable)}</div></div>
        <button
          type="button"
          {...bindTap<HTMLButtonElement>({ kind: 'action', id: 'checkout.order.submit' }, { onTrigger: handleSubmit })}
          className="mt-pressable h-12 rounded-[16px] bg-[#181814] px-7 text-[13px] font-black text-[#ffd22f] shadow-[0_10px_24px_rgba(24,24,20,0.16)]"
        >
          {s.checkout_submit}
        </button>
      </footer>
    </div>
  );
};

const PriceRow: React.FC<{ label: string; value: string; accent?: boolean }> = ({ label, value, accent }) => (
  <div className={`flex justify-between ${accent ? 'font-bold text-[#df4d2c]' : ''}`}><span>{label}</span><span>{value}</span></div>
);

export default CheckoutPage;
