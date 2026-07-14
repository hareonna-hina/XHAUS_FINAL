import React from 'react';
import { IcChat, IcChevronRight, IcGift, IcLocation, IcWallet } from '../res/icons';
import { useMeituanLiteStore } from '../state';
import { useAppStrings } from '@/os/useAppStrings';
import { strings } from '../res/strings';
import { stringsEn } from '../res/strings.en';
import { useMeituanLiteGestures } from '../hooks/useMeituanLiteGestures';
import { formatPrice } from '../components/Price';
import TabBar from '../components/TabBar';

const MePage: React.FC = () => {
  const s = useAppStrings(strings, stringsEn);
  const { bindTap } = useMeituanLiteGestures();
  const user = useMeituanLiteStore((state) => state.userProfile);
  const orderCount = useMeituanLiteStore((state) => state.orders.length);

  const staticEntries = [
    { icon: IcWallet, color: '#3476cf', label: s.me_wallet },
    { icon: IcLocation, color: '#1e9f69', label: s.me_address },
    { icon: IcGift, color: '#e75a3b', label: s.me_balance },
    { icon: IcChat, color: '#7658c7', label: s.me_service },
  ];

  return (
    <div className="flex h-full flex-col bg-[#f5f4f0]" data-status-bar-foreground="light">
      <header className="relative flex-shrink-0 overflow-hidden bg-[#181814] px-4 pb-8 pt-12 text-white">
        <span className="absolute -right-12 -top-20 h-48 w-48 rounded-full border border-white/10" />
        <span className="text-[8px] font-black tracking-[0.17em] text-[#ffd22f]">{s.me_demo_profile}</span>
        <div className="relative mt-4 flex items-center gap-3">
          <span className="flex h-16 w-16 items-center justify-center rounded-[22px] bg-[linear-gradient(145deg,#ffe47b,#ffd22f)] text-[30px] shadow-[0_16px_36px_rgba(0,0,0,0.22)]">🧑</span>
          <div className="min-w-0 flex-1"><h1 className="truncate text-[21px] font-black tracking-[-0.04em]">{user.name}</h1><p className="mt-1 text-[10px] font-semibold text-white/50">{s.me_membership}</p><p className="mt-0.5 text-[9px] text-white/35">{user.phone}</p></div>
        </div>
      </header>

      <main className="flex-1 overflow-y-auto px-3 pb-4" data-scroll-container="main" data-scroll-direction="vertical">
        <section className="relative -mt-4 grid grid-cols-2 gap-2 rounded-[24px] bg-[#ffd22f] p-3 shadow-[0_16px_36px_rgba(111,82,0,0.13)]">
          <div className="rounded-[18px] bg-white/55 p-3"><span className="text-[9px] font-bold text-[#181814]/50">{s.me_balance}</span><div className="mt-1 text-[20px] font-black tracking-[-0.04em]">¥{formatPrice(user.balance)}</div></div>
          <button type="button" {...bindTap<HTMLButtonElement>('tab.orders')} className="mt-pressable rounded-[18px] bg-[#181814] p-3 text-left text-white"><span className="text-[9px] font-bold text-white/45">{s.me_orders}</span><div className="mt-1 flex items-center justify-between"><span className="text-[20px] font-black">{orderCount}</span><IcChevronRight size={16} className="text-[#ffd22f]" /></div></button>
        </section>

        <section className="mt-surface mt-3 rounded-[24px] px-3 py-1">
          {staticEntries.map((entry) => {
            const Icon = entry.icon;
            return (
              <div key={entry.label} className="flex min-h-[58px] items-center gap-3 border-b border-[#181814]/[0.055] last:border-0">
                <span className="flex h-9 w-9 items-center justify-center rounded-[13px] text-white" style={{ background: entry.color }}><Icon size={17} /></span>
                <span className="flex-1 text-[12px] font-bold text-[#4c4b45]">{entry.label}</span>
                <IcChevronRight size={14} className="text-[#b2b0a7]" />
              </div>
            );
          })}
        </section>

        <div className="mt-3 rounded-[18px] border border-dashed border-[#181814]/15 px-4 py-3 text-[9px] leading-4 text-[#8d8b82]">{s.checkout_demo_notice} · XHUAS / MobileGym showcase profile</div>
      </main>
      <TabBar />
    </div>
  );
};

export default MePage;
