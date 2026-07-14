import React, { useMemo, useRef, useState } from 'react';
import { useParams, useSearchParams } from 'react-router-dom';
import { IcClock, IcFire, IcNavBack, IcSearch, IcStar } from '../res/icons';
import { SHOP_BY_ID } from '../data';
import { selectCartLines, useMeituanLiteStore } from '../state';
import { useAppStrings } from '@/os/useAppStrings';
import { strings } from '../res/strings';
import { stringsEn } from '../res/strings.en';
import { useMeituanLiteGestures } from '../hooks/useMeituanLiteGestures';
import ProductItem from '../components/ProductItem';
import CartBar from '../components/CartBar';
import CartSheet from '../components/CartSheet';
import FoodArtwork from '../components/FoodArtwork';

const ShopPage: React.FC = () => {
  const s = useAppStrings(strings, stringsEn);
  const { bindBack, bindTap } = useMeituanLiteGestures();
  const { shopId } = useParams<{ shopId: string }>();
  const [searchParams] = useSearchParams();
  const cartOpen = searchParams.get('cart') === 'open';
  const shop = shopId ? SHOP_BY_ID[shopId] : undefined;

  const lines = useMeituanLiteStore(selectCartLines);
  const addToCart = useMeituanLiteStore((state) => state.addToCart);
  const changeQty = useMeituanLiteStore((state) => state.changeQty);
  const qtyMap = useMemo(() => {
    const quantities: Record<string, number> = {};
    for (const line of lines) quantities[line.productId] = line.qty;
    return quantities;
  }, [lines]);

  const [activeCat, setActiveCat] = useState(shop?.categories[0]?.id ?? '');
  const groupRefs = useRef<Record<string, HTMLDivElement | null>>({});

  if (!shop) {
    return (
      <div className="flex h-full flex-col bg-[#f5f4f0]" data-status-bar-foreground="dark">
        <div className="px-4 pb-3 pt-10">
          <button type="button" {...bindBack<HTMLButtonElement>()} className="mt-pressable flex h-10 w-10 items-center justify-center rounded-xl bg-white">
            <IcNavBack size={20} />
          </button>
        </div>
        <div className="flex flex-1 items-center justify-center text-[#99978e]">{s.empty}</div>
      </div>
    );
  }

  const scrollToCat = (categoryId: string) => {
    setActiveCat(categoryId);
    groupRefs.current[categoryId]?.scrollIntoView({ block: 'start', behavior: 'smooth' });
  };
  const promoText = shop.promotions.find((promotion) => promotion.type === '满减')?.text;

  return (
    <div className="relative flex h-full flex-col bg-[#f5f4f0]" data-status-bar-foreground="light">
      <div className="relative h-[150px] flex-shrink-0 overflow-hidden bg-[#1f1f1b] px-4 pt-10">
        <span className="absolute -right-16 -top-20 h-48 w-48 rounded-full border border-white/10" />
        <button
          type="button"
          {...bindBack<HTMLButtonElement>()}
          className="mt-pressable relative z-10 flex h-9 w-9 items-center justify-center rounded-full bg-black/25 text-white backdrop-blur-sm"
        >
          <IcNavBack size={20} />
        </button>
        <span className="absolute left-[58px] top-[47px] text-[9px] font-bold tracking-[0.15em] text-white/50">MEITUAN SELECT</span>
        <span className="absolute right-4 top-10 flex h-9 w-9 items-center justify-center rounded-full bg-black/25 text-white/80 backdrop-blur-sm">
          <IcSearch size={17} />
        </span>
        <FoodArtwork
          emoji={shop.emoji}
          color={shop.coverColor}
          className="absolute -bottom-12 right-3 h-[152px] w-[152px] rounded-full"
          emojiClassName="text-[66px]"
          label={shop.name}
        />
      </div>

      <div className="relative z-[2] -mt-12 mx-3 flex-shrink-0 rounded-[24px] bg-[#fffefa] px-4 pb-3.5 pt-4 shadow-[0_18px_42px_rgba(24,24,20,0.13)]">
        <div className="pr-[82px]">
          <div className="flex items-center gap-1.5">
            <h1 className="truncate text-[18px] font-black tracking-[-0.035em] text-[#181814]">{shop.name}</h1>
            {shop.tags.includes('品牌') && <span className="rounded-full bg-[#181814] px-1.5 py-0.5 text-[8px] font-bold text-white">品牌</span>}
          </div>
          <div className="mt-1.5 flex items-center gap-1.5 text-[10px] text-[#77766f]">
            <span className="flex items-center gap-0.5 font-bold text-[#df4d2c]"><IcStar size={11} className="fill-[#f6bd1b] text-[#f6bd1b]" />{shop.rating}</span>
            <span>·</span><span>{s.shop_month_sales}{shop.monthSales}</span>
          </div>
        </div>
        <div className="mt-3 grid grid-cols-3 divide-x divide-[#181814]/[0.07] rounded-[14px] bg-[#f5f4f0] px-1 py-2.5 text-center">
          <div><span className="block text-[12px] font-black text-[#181814]">{shop.deliveryTime}</span><span className="text-[8px] text-[#8d8b82]">{s.shop_delivery_time}</span></div>
          <div><span className="block text-[12px] font-black text-[#181814]">¥{shop.deliveryFee}</span><span className="text-[8px] text-[#8d8b82]">{s.shop_delivery_fee}</span></div>
          <div><span className="block text-[12px] font-black text-[#181814]">{shop.distance}km</span><span className="text-[8px] text-[#8d8b82]">{s.home_demo_area}</span></div>
        </div>
        {promoText && (
          <div className="mt-2.5 flex items-center gap-2 rounded-xl bg-[#fff0e9] px-2.5 py-2 text-[9px] font-semibold text-[#a44831]">
            <IcFire size={12} className="text-[#ee5935]" />
            <span className="truncate">{promoText}</span>
          </div>
        )}
      </div>

      <div className="flex h-11 flex-shrink-0 items-end gap-7 px-5">
        {[s.shop_menu, s.shop_reviews, s.shop_info].map((label, index) => (
          <span key={label} className={`relative pb-2 text-[12px] font-bold ${index === 0 ? 'text-[#181814]' : 'text-[#9a988f]'}`}>
            {label}
            {index === 0 && <span className="absolute bottom-0 left-1/2 h-[3px] w-5 -translate-x-1/2 rounded-full bg-[#ffd22f]" />}
          </span>
        ))}
        <span className="ml-auto flex items-center gap-1 pb-2 text-[8px] font-medium text-[#aaa89f]"><IcClock size={10} />{s.shop_delivery_by}</span>
      </div>

      <div className="flex min-h-0 flex-1 border-t border-[#181814]/[0.055]">
        <div className="no-scrollbar w-[76px] flex-shrink-0 overflow-y-auto bg-[#eeece6]" data-scroll-container="category" data-scroll-direction="vertical">
          {shop.categories.map((category) => (
            <button
              key={category.id}
              type="button"
              {...bindTap<HTMLButtonElement>(
                { kind: 'action', id: 'shop.category.select.item' },
                { params: { categoryId: category.id }, onTrigger: () => scrollToCat(category.id) },
              )}
              className={`mt-pressable relative min-h-[52px] w-full px-2 text-left text-[11px] ${activeCat === category.id ? 'bg-[#fffefa] font-black text-[#181814]' : 'font-medium text-[#7f7d74]'}`}
            >
              {activeCat === category.id && <span className="absolute left-0 top-1/2 h-5 w-[3px] -translate-y-1/2 rounded-r-full bg-[#ffd22f]" />}
              {category.name}
            </button>
          ))}
        </div>

        <div className="flex-1 overflow-y-auto bg-[#fffefa]" data-scroll-container="main" data-scroll-direction="vertical">
          <div className="px-3 pb-1 pt-3">
            <span className="text-[13px] font-black tracking-[-0.02em] text-[#181814]">{s.shop_signature}</span>
            <p className="mt-0.5 line-clamp-1 text-[9px] text-[#99978e]">{shop.notice}</p>
          </div>
          {shop.categories.map((category) => {
            const products = shop.products.filter((product) => product.categoryId === category.id);
            if (products.length === 0) return null;
            return (
              <div key={category.id} ref={(element) => { groupRefs.current[category.id] = element; }}>
                <div className="sticky top-0 z-[1] bg-[#fffefa]/95 px-3 py-2 text-[11px] font-black text-[#57564f] backdrop-blur-sm">{category.name}</div>
                {products.map((product) => (
                  <ProductItem
                    key={product.id}
                    product={product}
                    qty={qtyMap[product.id] ?? 0}
                    onAdd={() => addToCart(shop.id, product.id)}
                    onDecrease={() => changeQty(product.id, -1)}
                  />
                ))}
              </div>
            );
          })}
          <div className="h-2" />
        </div>
      </div>

      <CartBar shop={shop} />
      {cartOpen && <CartSheet shop={shop} />}
    </div>
  );
};

export default ShopPage;
