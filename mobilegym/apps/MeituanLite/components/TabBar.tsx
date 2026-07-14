import React from 'react';
import { useLocation } from 'react-router-dom';
import { TABS } from '../data';
import { useAppStrings } from '@/os/useAppStrings';
import { strings } from '../res/strings';
import { stringsEn } from '../res/strings.en';
import { useMeituanLiteGestures } from '../hooks/useMeituanLiteGestures';

/** 底部 TabBar：首页 / 订单 / 我的 */
const TabBar: React.FC = () => {
  const s = useAppStrings(strings, stringsEn);
  const location = useLocation();
  const { bindTap } = useMeituanLiteGestures();
  const current = location.pathname;

  const bindingFor = (tabId: string) => {
    if (tabId === 'home') return bindTap<HTMLButtonElement>('tab.home');
    if (tabId === 'orders') return bindTap<HTMLButtonElement>('tab.orders');
    return bindTap<HTMLButtonElement>('tab.me');
  };

  return (
    <div
      data-hide-on-keyboard
      className="flex h-[58px] flex-shrink-0 items-center justify-around border-t border-[#181814]/[0.06] bg-[#fffefa]/95 pb-safe"
    >
      {TABS.map((tab) => {
        const Icon = tab.icon;
        const active = current === tab.route;
        return (
          <button
            key={tab.id}
            type="button"
            className="mt-pressable flex flex-1 flex-col items-center justify-center gap-1 rounded-2xl py-1"
            {...bindingFor(tab.id)}
          >
            <Icon
              size={22}
              strokeWidth={active ? 2.4 : 1.8}
              className={active ? 'text-[#181814]' : 'text-[#aaa89f]'}
            />
            <span
              className={`text-[10px] ${active ? 'font-bold text-[#181814]' : 'text-[#aaa89f]'}`}
            >
              {s[tab.label]}
            </span>
          </button>
        );
      })}
    </div>
  );
};

export default TabBar;
