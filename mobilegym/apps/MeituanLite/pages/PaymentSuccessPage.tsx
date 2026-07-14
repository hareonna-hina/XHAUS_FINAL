import React from 'react';
import { useParams } from 'react-router-dom';
import { IcCheck, IcClock, IcOrder } from '../res/icons';
import { useMeituanLiteStore } from '../state';
import { useAppStrings } from '@/os/useAppStrings';
import { strings } from '../res/strings';
import { stringsEn } from '../res/strings.en';
import { useMeituanLiteGestures } from '../hooks/useMeituanLiteGestures';
import { formatPrice } from '../components/Price';

const PaymentSuccessPage: React.FC = () => {
  const s = useAppStrings(strings, stringsEn);
  const { bindTap } = useMeituanLiteGestures();
  const { orderId } = useParams<{ orderId: string }>();
  const order = useMeituanLiteStore((state) => state.orders.find((item) => item.id === orderId));
  const progress = [
    s.pay_success_progress_paid,
    s.pay_success_progress_accept,
    s.pay_success_progress_cook,
    s.pay_success_progress_deliver,
  ];

  return (
    <div className="flex h-full flex-col bg-[#f5f4f0]" data-status-bar-foreground="light">
      <section className="relative flex-shrink-0 overflow-hidden bg-[linear-gradient(145deg,#176f4d_0%,#1e9f69_100%)] px-5 pb-7 pt-12 text-white">
        <span className="absolute -right-14 -top-20 h-52 w-52 rounded-full border border-white/10" />
        <span className="absolute -bottom-20 -left-16 h-48 w-48 rounded-full bg-white/[0.04]" />
        <div className="relative flex flex-col items-center">
          <span className="mt-success-mark flex h-[68px] w-[68px] items-center justify-center rounded-[24px] bg-white text-[#1e9f69] shadow-[0_18px_42px_rgba(5,63,41,0.30)]"><IcCheck size={37} strokeWidth={3} /></span>
          <span className="mt-5 text-[8px] font-black tracking-[0.17em] text-white/55">{s.pay_success_kicker}</span>
          <h1 className="mt-2 text-[24px] font-black tracking-[-0.045em]">{s.pay_success_title}</h1>
          <p className="mt-1 text-[11px] text-white/65">{s.pay_success_message}</p>
          {order && <div className="mt-4 rounded-full bg-black/15 px-4 py-2 text-[11px] font-bold">¥{formatPrice(order.totalPayable)} · {order.shopName}</div>}
        </div>
      </section>

      <main className="flex-1 overflow-y-auto px-3 pb-4" data-scroll-container="main" data-scroll-direction="vertical">
        <section className="mt-surface mt-3 rounded-[24px] p-4">
          <div className="flex items-center gap-2"><IcClock size={16} className="text-[#1e9f69]" /><span className="text-[12px] font-black text-[#181814]">{order?.etaText ?? s.pay_success_status}</span><span className="ml-auto rounded-full bg-[#e5f5ed] px-2 py-1 text-[8px] font-bold text-[#1e845b]">LIVE</span></div>
          <div className="mt-5 flex items-start">
            {progress.map((label, index) => {
              const active = index < 2;
              return (
                <React.Fragment key={label}>
                  <div className="flex w-[58px] flex-col items-center text-center">
                    <span className={`flex h-6 w-6 items-center justify-center rounded-full border-2 text-[9px] font-black ${active ? 'border-[#1e9f69] bg-[#1e9f69] text-white' : 'border-[#d8d6ce] bg-white text-[#aaa89f]'}`}>{active ? <IcCheck size={12} strokeWidth={3} /> : index + 1}</span>
                    <span className={`mt-1.5 text-[8px] font-bold ${active ? 'text-[#3c765f]' : 'text-[#aaa89f]'}`}>{label}</span>
                  </div>
                  {index < progress.length - 1 && <span className={`mt-3 h-[2px] flex-1 ${index === 0 ? 'bg-[#1e9f69]' : 'bg-[#dedcd5]'}`} />}
                </React.Fragment>
              );
            })}
          </div>
        </section>

        <section className="mt-surface mt-3 rounded-[24px] p-4 text-[11px]">
          <div className="mb-3 flex items-center gap-2"><IcOrder size={16} className="text-[#77766f]" /><span className="font-black text-[#181814]">{s.order_detail_title}</span></div>
          <InfoRow label={s.pay_success_order_no} value={order?.id ?? '-'} />
          <InfoRow label={s.order_status} value={s.pay_success_status} accent />
          <InfoRow label={s.pay_success_eta} value={order?.etaText ?? '-'} />
        </section>
      </main>

      <footer className="grid flex-shrink-0 grid-cols-2 gap-2 border-t border-[#181814]/[0.06] bg-[#fffefa] px-4 py-2.5">
        <button
          type="button"
          disabled={!order}
          {...(order ? bindTap<HTMLButtonElement>('paymentSuccess.viewOrder', { params: { orderId: order.id } }) : {})}
          className="mt-pressable h-12 rounded-[16px] border border-[#181814]/10 text-[12px] font-black text-[#4c4b45] disabled:opacity-40"
        >
          {s.pay_success_view_order}
        </button>
        <button type="button" {...bindTap<HTMLButtonElement>('paymentSuccess.backHome')} className="mt-pressable h-12 rounded-[16px] bg-[#181814] text-[12px] font-black text-[#ffd22f]">{s.pay_success_back_home}</button>
      </footer>
    </div>
  );
};

const InfoRow: React.FC<{ label: string; value: string; accent?: boolean }> = ({ label, value, accent }) => (
  <div className="flex items-center justify-between border-t border-[#181814]/[0.055] py-2.5 first:border-0"><span className="text-[#929087]">{label}</span><span className={`max-w-[210px] truncate font-bold ${accent ? 'text-[#1e9f69]' : 'text-[#4c4b45]'}`}>{value}</span></div>
);

export default PaymentSuccessPage;
