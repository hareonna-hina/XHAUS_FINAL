import React from 'react';
import { IcChevronRight, IcClock } from '../res/icons';
import { fromTimestamp } from '@/os/TimeService';
import { useMeituanLiteStore } from '../state';
import { useAppStrings } from '@/os/useAppStrings';
import { strings } from '../res/strings';
import { stringsEn } from '../res/strings.en';
import { useMeituanLiteGestures } from '../hooks/useMeituanLiteGestures';
import { formatPrice } from '../components/Price';
import FoodArtwork from '../components/FoodArtwork';
import TabBar from '../components/TabBar';
import type { OrderStatus } from '../types';

const STATUS_STYLE: Record<OrderStatus, string> = {
  待支付: 'bg-[#fff0d6] text-[#ad6900]',
  商家已接单: 'bg-[#e7f5ee] text-[#19734f]',
  骑手待接单: 'bg-[#eaf1fb] text-[#326cae]',
  配送中: 'bg-[#eaf1fb] text-[#326cae]',
  已完成: 'bg-[#efeee9] text-[#77766f]',
};

const OrdersPage: React.FC = () => {
  const s = useAppStrings(strings, stringsEn);
  const { bindTap } = useMeituanLiteGestures();
  const orders = useMeituanLiteStore((state) => state.orders);

  return (
    <div className="flex h-full flex-col bg-[#f5f4f0]" data-status-bar-foreground="dark">
      <header className="flex-shrink-0 bg-[#ffd22f] px-4 pb-5 pt-11">
        <span className="text-[8px] font-black tracking-[0.16em] text-[#181814]/50">YOUR MEALS</span>
        <h1 className="mt-1 text-[24px] font-black tracking-[-0.045em] text-[#181814]">{s.orders_title}</h1>
        <p className="mt-1 text-[10px] font-medium text-[#181814]/55">{s.orders_subtitle}</p>
      </header>

      <main className="flex-1 overflow-y-auto px-3 py-3" data-scroll-container="main" data-scroll-direction="vertical">
        {orders.length === 0 ? (
          <div className="mt-surface mt-2 rounded-[24px] px-5 py-20 text-center"><span className="text-4xl">🍽️</span><p className="mt-3 text-[12px] font-semibold text-[#88867d]">{s.orders_empty}</p></div>
        ) : orders.map((order) => {
          const created = fromTimestamp(order.createdAt);
          const dateLabel = `${created.getMonth() + 1}/${created.getDate()} ${String(created.getHours()).padStart(2, '0')}:${String(created.getMinutes()).padStart(2, '0')}`;
          return (
            <button
              key={order.id}
              type="button"
              {...bindTap<HTMLButtonElement>('orders.openOrder', { params: { orderId: order.id } })}
              className="mt-pressable mt-surface mb-3 w-full rounded-[23px] p-3 text-left"
            >
              <div className="flex items-center gap-3">
                <FoodArtwork emoji={order.shopEmoji} color="#f2d57b" className="h-12 w-12 rounded-[16px]" emojiClassName="text-2xl" label={order.shopName} />
                <div className="min-w-0 flex-1"><span className="block truncate text-[14px] font-black tracking-[-0.02em]">{order.shopName}</span><span className="mt-1 flex items-center gap-1 text-[9px] text-[#99978e]"><IcClock size={10} />{dateLabel}</span></div>
                <span className={`rounded-full px-2 py-1 text-[8px] font-bold ${STATUS_STYLE[order.status]}`}>{order.status}</span>
              </div>
              <div className="mt-3 rounded-[15px] bg-[#f5f4f0] px-3 py-2.5">
                <p className="truncate text-[10px] text-[#77766f]">{order.items.map((item) => `${item.name} ×${item.qty}`).join(' · ')}</p>
                <div className="mt-2 flex items-center justify-between"><span className="text-[9px] text-[#99978e]">{order.items.reduce((sum, item) => sum + item.qty, 0)} {s.cart_item_count}</span><span className="text-[14px] font-black text-[#ed4d2c]">¥{formatPrice(order.totalPayable)}</span></div>
              </div>
              <div className="mt-2 flex items-center justify-end gap-1 text-[9px] font-bold text-[#77766f]">{s.order_detail_title}<IcChevronRight size={12} /></div>
            </button>
          );
        })}
      </main>
      <TabBar />
    </div>
  );
};

export default OrdersPage;
