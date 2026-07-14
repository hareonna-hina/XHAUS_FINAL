import React from 'react';
import { useParams } from 'react-router-dom';
import { IcCard, IcChat, IcCheck, IcNavBack, IcShield, IcWallet } from '../res/icons';
import { useMeituanLiteStore } from '../state';
import { useAppStrings } from '@/os/useAppStrings';
import { strings } from '../res/strings';
import { stringsEn } from '../res/strings.en';
import { useMeituanLiteGestures } from '../hooks/useMeituanLiteGestures';
import { formatPrice } from '../components/Price';
import type { PaymentMethod } from '../types';

const PaymentPage: React.FC = () => {
  const s = useAppStrings(strings, stringsEn);
  const { bindBack, bindTap, go } = useMeituanLiteGestures();
  const { orderId } = useParams<{ orderId: string }>();
  const order = useMeituanLiteStore((state) => state.orders.find((item) => item.id === orderId));
  const paymentMethod = useMeituanLiteStore((state) => state.paymentMethod);
  const balance = useMeituanLiteStore((state) => state.userProfile.balance);
  const selectPayment = useMeituanLiteStore((state) => state.selectPayment);
  const markOrderPaid = useMeituanLiteStore((state) => state.markOrderPaid);

  const methods: Array<{ id: PaymentMethod; label: string; icon: React.FC<any>; color: string; desc?: string }> = [
    { id: 'balance', label: s.pay_method_balance, icon: IcWallet, color: '#d29400', desc: `${s.pay_balance} ¥${formatPrice(balance)}` },
    { id: 'bankcard', label: s.pay_method_bankcard, icon: IcCard, color: '#3578d3' },
    { id: 'wechat', label: s.pay_method_wechat, icon: IcChat, color: '#1f9c61' },
    { id: 'alipay', label: s.pay_method_alipay, icon: IcShield, color: '#1677ff' },
  ];

  const confirmPayment = () => {
    if (!order) return;
    markOrderPaid(order.id);
    go('payment.toSuccess', { orderId: order.id });
  };

  if (!order) {
    return (
      <div className="flex h-full flex-col bg-[#f5f4f0]" data-status-bar-foreground="dark">
        <div className="px-4 pb-3 pt-10"><button type="button" {...bindBack<HTMLButtonElement>()} className="mt-pressable flex h-10 w-10 items-center justify-center rounded-xl bg-white"><IcNavBack size={20} /></button></div>
        <div className="flex flex-1 items-center justify-center text-[#99978e]">{s.empty}</div>
      </div>
    );
  }

  return (
    <div className="flex h-full flex-col bg-[#f5f4f0]" data-status-bar-foreground="dark">
      <header className="flex flex-shrink-0 items-center bg-[#fffefa] px-3 pb-3 pt-10">
        <button type="button" {...bindBack<HTMLButtonElement>()} className="mt-pressable flex h-10 w-10 items-center justify-center rounded-xl"><IcNavBack size={20} /></button>
        <div className="flex-1 text-center"><h1 className="text-[15px] font-black tracking-[-0.025em]">{s.pay_title}</h1><span className="text-[8px] font-bold tracking-[0.13em] text-[#aaa89f]">{s.pay_demo_badge}</span></div>
        <span className="w-10" />
      </header>

      <main className="flex-1 overflow-y-auto px-3 pb-4" data-scroll-container="main" data-scroll-direction="vertical">
        <section className="mt-3 overflow-hidden rounded-[26px] bg-[#181814] px-5 pb-5 pt-4 text-white shadow-[0_18px_42px_rgba(24,24,20,0.16)]">
          <div className="flex items-center justify-between text-[9px] font-bold tracking-[0.12em] text-white/45"><span>AMOUNT DUE</span><span className="rounded-full bg-white/[0.08] px-2 py-1 text-[#ffd75a]">{s.pay_countdown}</span></div>
          <div className="mt-5 flex items-end justify-between">
            <div><span className="text-[13px] text-white/60">¥</span><span className="ml-1 text-[40px] font-black leading-none tracking-[-0.055em]">{formatPrice(order.totalPayable)}</span></div>
            <span className="mb-1 flex h-11 w-11 items-center justify-center rounded-[15px] bg-[#ffd22f] text-[#181814]"><IcShield size={22} strokeWidth={2.2} /></span>
          </div>
          <div className="mt-5 border-t border-white/10 pt-3"><span className="block truncate text-[11px] font-semibold text-white/80">{s.pay_to_merchant.replace('{0}', order.shopName)}</span><span className="mt-0.5 block text-[9px] text-white/35">{s.pay_secure_service}</span></div>
        </section>

        <div className="mb-2 mt-5 flex items-end justify-between px-1"><h2 className="text-[15px] font-black tracking-[-0.025em]">{s.pay_method}</h2><span className="text-[8px] font-bold tracking-[0.14em] text-[#aaa89f]">SELECT ONE</span></div>
        <section className="mt-surface overflow-hidden rounded-[22px] px-3">
          {methods.map((method) => {
            const Icon = method.icon;
            const selected = paymentMethod === method.id;
            return (
              <button
                key={method.id}
                type="button"
                {...bindTap<HTMLButtonElement>(
                  { kind: 'action', id: 'payment.method.select.option' },
                  { params: { methodId: method.id }, onTrigger: () => selectPayment(method.id) },
                )}
                className="mt-pressable flex min-h-[62px] w-full items-center gap-3 border-b border-[#181814]/[0.055] py-2.5 text-left last:border-0"
              >
                <span className="flex h-10 w-10 items-center justify-center rounded-[14px] text-white" style={{ background: method.color }}><Icon size={19} /></span>
                <div className="min-w-0 flex-1"><span className="block text-[13px] font-bold text-[#282823]">{method.label}</span>{method.desc && <span className="text-[9px] text-[#929087]">{method.desc}</span>}</div>
                <span className={`flex h-5 w-5 items-center justify-center rounded-full border ${selected ? 'border-[#181814] bg-[#181814] text-[#ffd22f]' : 'border-[#cfcdc4] text-transparent'}`}><IcCheck size={12} strokeWidth={3} /></span>
              </button>
            );
          })}
        </section>

        <div className="mt-3 flex items-start gap-2 rounded-[16px] border border-[#d3eadf] bg-[#edf8f2] px-3 py-2.5">
          <IcShield size={14} className="mt-0.5 flex-shrink-0 text-[#1e9f69]" />
          <div><span className="block text-[10px] font-bold text-[#267455]">{s.pay_simulated_notice}</span><span className="text-[8px] leading-3 text-[#5a8d76]">OpenClaw / MobileGym local transaction sandbox</span></div>
        </div>
      </main>

      <footer className="flex-shrink-0 border-t border-[#181814]/[0.06] bg-[#fffefa] px-4 py-2.5">
        <button
          type="button"
          {...bindTap<HTMLButtonElement>(
            { kind: 'action', id: 'payment.confirm.submit' },
            { params: { orderId: order.id }, onTrigger: confirmPayment },
          )}
          className="mt-pressable flex h-12 w-full items-center justify-center rounded-[16px] bg-[#ffd22f] text-[13px] font-black text-[#181814] shadow-[0_10px_24px_rgba(124,91,0,0.14)]"
        >
          {s.pay_confirm} · ¥{formatPrice(order.totalPayable)}
        </button>
      </footer>
    </div>
  );
};

export default PaymentPage;
