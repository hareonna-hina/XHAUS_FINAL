import React from 'react';
import { IcLocation, IcChevronDown, IcSearch, IcBell, IcArrowRight } from '../res/icons';
import { MEITUAN_LITE_CONFIG } from '../data';
import { useMeituanLiteStore } from '../state';
import { useAppStrings } from '@/os/useAppStrings';
import { strings } from '../res/strings';
import { stringsEn } from '../res/strings.en';
import { useMeituanLiteGestures } from '../hooks/useMeituanLiteGestures';
import CategoryGrid from '../components/CategoryGrid';
import BannerStrip from '../components/BannerStrip';
import ShopCard from '../components/ShopCard';
import TabBar from '../components/TabBar';
import FoodArtwork from '../components/FoodArtwork';

const HomePage: React.FC = () => {
  const s = useAppStrings(strings, stringsEn);
  const { bindTap } = useMeituanLiteGestures();
  const addressId = useMeituanLiteStore((st) => st.addressId);
  const address = MEITUAN_LITE_CONFIG.addresses.find((a) => a.id === addressId);
  const featuredShop = MEITUAN_LITE_CONFIG.shops[0];

  return (
    <div className="flex h-full flex-col bg-[#f5f4f0]" data-status-bar-foreground="dark">
      <div className="flex-shrink-0 bg-[linear-gradient(145deg,#ffdc59_0%,#ffd22f_58%,#f9bf21_100%)] px-4 pb-4 pt-10">
        <div className="flex items-start justify-between">
          <div className="min-w-0">
            <div className="flex items-center gap-1 text-[10px] font-bold uppercase tracking-[0.12em] text-[#181814]/55">
              <IcLocation size={12} strokeWidth={2.4} />
              {s.home_demo_area}
            </div>
            <button type="button" className="mt-1 flex max-w-[250px] items-center gap-1 text-left">
              <span className="truncate text-[14px] font-black tracking-[-0.02em] text-[#181814]">
                {address ? address.detail : s.home_location_hint}
              </span>
              <IcChevronDown size={14} className="flex-shrink-0 text-[#181814]/60" />
            </button>
          </div>
          <span className="flex h-9 w-9 items-center justify-center rounded-full bg-white/45 text-[#181814] shadow-[inset_0_0_0_1px_rgba(24,24,20,0.05)]">
            <IcBell size={18} strokeWidth={2} />
          </span>
        </div>

        <button
          type="button"
          {...bindTap<HTMLButtonElement>('search.open')}
          className="mt-pressable mt-4 flex h-11 w-full items-center gap-2.5 rounded-[16px] bg-[#fffefa] px-3.5 text-left shadow-[0_8px_22px_rgba(92,66,0,0.10)]"
        >
          <IcSearch size={17} className="text-[#181814]/55" />
          <span className="text-[12px] font-medium text-[#77766f]">{s.home_search_placeholder}</span>
          <span className="ml-auto rounded-lg bg-[#181814] px-2 py-1 text-[8px] font-black tracking-[0.08em] text-[#ffd22f]">SEARCH</span>
        </button>
      </div>

      <div
        className="flex-1 overflow-y-auto pb-2"
        data-scroll-container="main"
        data-scroll-direction="vertical"
      >
        <div className="px-4 pt-4">
          <button
            type="button"
            {...bindTap<HTMLButtonElement>('shop.open', { params: { shopId: featuredShop.id } })}
            className="mt-pressable relative flex h-[166px] w-full overflow-hidden rounded-[26px] bg-[#20201c] p-5 text-left text-white shadow-[0_18px_40px_rgba(24,24,20,0.16)]"
          >
            <div className="relative z-[2] flex max-w-[190px] flex-col">
              <span className="text-[9px] font-bold tracking-[0.16em] text-[#ffd75a]">{s.home_hero_eyebrow}</span>
              <span className="mt-2 whitespace-pre-line text-[21px] font-black leading-[1.15] tracking-[-0.04em]">{s.home_hero_title}</span>
              <span className="mt-2 text-[9px] font-medium text-white/55">{s.home_hero_subtitle}</span>
              <span className="mt-auto flex w-fit items-center gap-1.5 rounded-full bg-[#ffd22f] px-3 py-1.5 text-[10px] font-black text-[#181814]">
                {s.home_hero_cta}<IcArrowRight size={12} strokeWidth={2.5} />
              </span>
            </div>
            <FoodArtwork
              emoji={featuredShop.emoji}
              color={featuredShop.coverColor}
              className="absolute -bottom-6 -right-7 h-[148px] w-[148px] rounded-full"
              emojiClassName="text-[62px]"
              label={featuredShop.name}
            />
            <span className="absolute -right-10 -top-12 h-32 w-32 rounded-full border border-white/10" />
          </button>
        </div>

        <CategoryGrid />
        <BannerStrip />

        <div className="px-4 pb-3 pt-6">
          <div className="flex items-end justify-between">
            <div>
              <span className="block text-[18px] font-black tracking-[-0.03em] text-[#181814]">{s.home_picks}</span>
              <span className="mt-0.5 block text-[10px] text-[#88867d]">{s.home_picks_note}</span>
            </div>
            <span className="text-[9px] font-bold tracking-[0.12em] text-[#a19f95]">NEARBY</span>
          </div>
          <div className="no-scrollbar mt-3 flex gap-2 overflow-x-auto">
            {[s.home_filter_all, s.home_filter_fast, s.home_filter_rating].map((label, index) => (
              <span
                key={label}
                className={`whitespace-nowrap rounded-full px-3 py-1.5 text-[10px] font-semibold ${index === 0 ? 'bg-[#181814] text-white' : 'border border-[#181814]/[0.08] bg-white text-[#77766f]'}`}
              >
                {label}
              </span>
            ))}
          </div>
        </div>
        <div>
          {MEITUAN_LITE_CONFIG.shops.map((shop) => (
            <ShopCard
              key={shop.id}
              shop={shop}
              openProps={bindTap<HTMLButtonElement>('shop.open', { params: { shopId: shop.id } })}
            />
          ))}
        </div>
        <div className="h-3" />
      </div>

      <TabBar />
    </div>
  );
};

export default HomePage;
