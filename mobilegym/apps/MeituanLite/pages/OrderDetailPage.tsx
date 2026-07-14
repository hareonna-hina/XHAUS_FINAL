import React from 'react';
import { useParams } from 'react-router-dom';
import { IcChevronRight, IcClock, IcLocation, IcNavBack } from '../res/icons';
import { fromTimestamp } from '@/os/TimeService';
import { SHOP_BY_ID } from '../data';
import { useMeituanLiteStore } from '../state';
import { useAppStrings } from '@/os/useAppStrings';
import { strings } from '../res/strings';
import { stringsEn } from '../res/strings.en';
import { useMeituanLiteGestures } from '../hooks/useMeituanLiteGestures';
import { formatPrice } from '../components/Price';
import FoodArtwork from '../components/FoodArtwork';
import type { PaymentMethod } from '../types';

const PAY_LABEL: Record<PaymentMethod, keyof typeof strings> = {
  balance: 'pay_method_balance',
  bankcard: 'pay_method_bankcard',
  wechat: 'pay_method_wechat',
  alipay: 'pay_method_alipay',
};

const OrderDetailPage: React.FC = () => {
  const s = useAppStrings(strings, stringsEn);
  const { bindBack, bindTap } = useMeituanLiteGestures();
  const { orderId } = useParams<{ orderId: string }>();
  const order = useMeituanLiteStore((state) => state.orders.find((item) => item.id === orderId));
  const shop = order ? SHOP_BY_ID[order.shopId] : undefined;

  if (!order) {
    return (
      <div className="flex h-full flex-col bg-[#f5f4f0]" data-status-bar-foreground="dark">
        <div className="px-4 pb-3 pt-10"><button type="button" {...bindBack<HTMLButtonElement>()} className="mt-pressable flex h-10 w-10 items-center justify-center rounded-xl bg-white"><IcNavBack size={20} /></button></div>
        <div className="flex flex-1 items-center justify-center text-[#99978e]">{s.empty}</div>
      </div>
    );
  }

  const created = fromTimestamp(order.createdAt);
  const timeLabel = `${created.getMonth() + 1}-${created.getDate()} ${String(created.getHours()).padStart(2, '0')}:${String(created.getMinutes()).padStart(2, '0')}`;

  return (
    <div className="flex h-full flex-col bg-[#f5f4f0]" data-status-bar-foreground="light">
      <header className="flex flex-shrink-0 items-center bg-[#181814] px-3 pb-4 pt-10 text-white">
        <button type="button" {...bindBack<HTMLButtonElement>()} className="mt-pressable flex h-10 w-10 items-center justify-center rounded-xl"><IcNavBack size={20} /></button>
        <div className="flex-1 text-center"><h1 className="text-[15px] font-black">{s.order_detail_title}</h1><span className="text-[8px] font-bold tracking-[0.14em] text-white/35">ORDER · {order.id.slice(-6)}</span></div>
        <span className="w-10" />
      </header>

      <main className="flex-1 overflow-y-auto px-3 pb-4" data-scroll-container="main" data-scroll-direction="vertical">
        <section className="mt-3 rounded-[24px] bg-[linear-gradient(145deg,#176f4d,#1e9f69)] p-4 text-white shadow-[0_16px_36px_rgba(20,105,72,0.18)]">
          <span className="text-[9px] font-black tracking-[0.13em] text-white/50">CURRENT STATUS</span>
          <div className="mt-2 flex items-end justify-between"><div><h2 className="text-[21px] font-black tracking-[-0.04em]">{order.status}</h2><p className="mt-1 text-[10px] text-white/65">{order.etaText}</p></div><span className="flex h-11 w-11 items-center justify-center rounded-[15px] bg-white/15"><IcClock size={21} /></span></div>
        </section>

        <section className="mt-surface mt-3 rounded-[24px] p-4">
          <div className="mb-3 flex items-center gap-3">
            <FoodArtwork emoji={order.shopEmoji} color={shop?.coverColor ?? '#f2d57b'} className="h-11 w-11 rounded-[15px]" emojiClassName="text-2xl" label={order.shopName} />
            <div className="min-w-0 flex-1"><h3 className="truncate text-[14px] font-black">{order.shopName}</h3><span className="text-[8px] font-bold tracking-[0.12em] text-[#aaa89f]">ITEMS · {order.items.reduce((sum, item) => sum + item.qty, 0)}</span></div>
          </div>
          {order.items.map((item) => (
            <div key={item.productId} className="flex items-center justify-between border-t border-[#181814]/[0.055] py-2.5"><div className="min-w-0 flex-1"><span className="block truncate text-[11px] font-medium text-[#57564f]">{item.name}</span><span className="text-[9px] text-[#aaa89f]">× {item.qty}</span></div><span className="text-[12px] font-bold">¥{formatPrice(item.price * item.qty)}</span></div>
          ))}
          <div className="space-y-2 border-t border-[#181814]/[0.055] pt-3 text-[10px] text-[#88867d]">
            <PriceLine label={s.cart_subtotal} value={`¥${formatPrice(order.subtotal)}`} />
            <PriceLine label={s.cart_packing} value={`¥${formatPrice(order.packingFee)}`} />
            <PriceLine label={s.cart_delivery} value={order.deliveryFee === 0 ? s.free : `¥${formatPrice(order.deliveryFee)}`} />
            {order.discount > 0 && <PriceLine label={s.cart_discount} value={`-¥${formatPrice(order.discount)}`} accent />}
            <div className="flex items-center justify-between pt-1 text-[13px] font-black text-[#181814]"><span>{s.order_total}</span><span className="text-[#ed4d2c]">¥{formatPrice(order.totalPayable)}</span></div>
          </div>
        </section>

        <section className="mt-surface mt-3 rounded-[24px] p-4">
          <div className="flex items-start gap-3"><span className="flex h-9 w-9 items-center justify-center rounded-[13px] bg-[#fff4c5] text-[#be8800]"><IcLocation size={17} /></span><div className="min-w-0 flex-1"><div className="text-[12px] font-black">{order.contact} <span className="ml-1 font-medium text-[#88867d]">{order.phone}</span></div><p className="mt-1 text-[10px] leading-4 text-[#77766f]">{order.addressDetail}</p></div></div>
          <div className="mt-3 space-y-2 border-t border-[#181814]/[0.055] pt-3 text-[10px]"><InfoLine label={s.order_pay_method} value={s[PAY_LABEL[order.paymentMethod]]} /><InfoLine label={s.order_time} value={timeLabel} /><InfoLine label={s.pay_success_order_no} value={order.id} />{order.remark && <InfoLine label={s.checkout_remark} value={order.remark} />}</div>
        </section>

        {shop && (
          <button type="button" {...bindTap<HTMLButtonElement>('shop.open', { params: { shopId: shop.id } })} className="mt-pressable mt-surface mt-3 flex w-full items-center rounded-[20px] px-4 py-3 text-left"><span className="flex-1 text-[11px] font-black text-[#4c4b45]">{s.order_again}</span><span className="flex items-center gap-1 text-[10px] font-bold text-[#a87700]">{s.shop_back_to_home}<IcChevronRight size={13} /></span></button>
        )}
      </main>
    </div>
  );
};

const PriceLine: React.FC<{ label: string; value: string; accent?: boolean }> = ({ label, value, accent }) => <div className={`flex justify-between ${accent ? 'font-bold text-[#df4d2c]' : ''}`}><span>{label}</span><span>{value}</span></div>;
const InfoLine: React.FC<{ label: string; value: string }> = ({ label, value }) => <div className="flex justify-between gap-4"><span className="flex-shrink-0 text-[#929087]">{label}</span><span className="truncate font-bold text-[#57564f]">{value}</span></div>;

export default OrderDetailPage;
