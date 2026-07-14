import React, { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { IcSearch, IcClose, IcNavBack } from '../res/icons';
import { MEITUAN_LITE_CONFIG } from '../data';
import { useMeituanLiteStore } from '../state';
import { useAppStrings } from '@/os/useAppStrings';
import { strings } from '../res/strings';
import { stringsEn } from '../res/strings.en';
import { useMeituanLiteGestures } from '../hooks/useMeituanLiteGestures';
import ShopCard from '../components/ShopCard';

const SearchPage: React.FC = () => {
  const s = useAppStrings(strings, stringsEn);
  const { bindBack, bindTap } = useMeituanLiteGestures();
  const [searchParams, setSearchParams] = useSearchParams();
  const initialQ = searchParams.get('q') ?? '';
  const [q, setQ] = useState(initialQ);
  const activeFilter = searchParams.get('filter') ?? 'all';

  const submitSearch = useMeituanLiteStore((st) => st.submitSearch);
  const clearSearch = useMeituanLiteStore((st) => st.clearSearch);

  const filtered = useMemo(() => {
    const query = q.trim().toLowerCase();
    let results = MEITUAN_LITE_CONFIG.shops.filter((shop) => {
      if (!query) return true;
      if (shop.name.toLowerCase().includes(query)) return true;
      if (shop.tags.some((t) => t.toLowerCase().includes(query))) return true;
      if (shop.products.some((p) => p.name.toLowerCase().includes(query))) return true;
      return false;
    });
    if (activeFilter === 'delivery') results = results.filter((shop) => shop.deliveryFee <= 2);
    if (activeFilter === 'fast') results = results.filter((shop) => shop.deliveryTime <= 28);
    if (activeFilter === 'rating') results = [...results].sort((a, b) => b.rating - a.rating);
    return results;
  }, [q, activeFilter]);

  const updateQuery = (value: string) => {
    setQ(value);
    setSearchParams((current) => {
      const next = new URLSearchParams(current);
      if (value.trim()) next.set('q', value);
      else next.delete('q');
      return next;
    }, { replace: true });
  };

  const updateFilter = (filter: string) => {
    setSearchParams((current) => {
      const next = new URLSearchParams(current);
      if (filter === 'all') next.delete('filter');
      else next.set('filter', filter);
      return next;
    }, { replace: true });
  };

  const filters = [
    { id: 'all', label: s.search_filter_all },
    { id: 'delivery', label: s.search_filter_delivery },
    { id: 'fast', label: s.search_filter_fast },
    { id: 'rating', label: s.search_filter_rating },
  ];

  // 记录搜索态（易失，仅 benchmark 判定"是否真的执行了搜索"用）
  useEffect(() => {
    const query = q.trim();
    if (!query) {
      clearSearch();
      return;
    }
    submitSearch(query, filtered.map((shop) => shop.id));
  }, [q, filtered, submitSearch, clearSearch]);

  return (
    <div className="flex h-full flex-col bg-[#f5f4f0]" data-status-bar-foreground="dark">
      <div className="flex-shrink-0 bg-[#fffefa] px-3 pb-3 pt-10 shadow-[0_8px_24px_rgba(24,24,20,0.05)]">
        <div className="flex items-center gap-2">
        <button type="button" {...bindBack<HTMLButtonElement>()} className="mt-pressable flex h-10 w-9 items-center justify-center rounded-xl">
          <IcNavBack size={20} className="text-[#181814]" />
        </button>
        <div className="flex h-10 flex-1 items-center gap-2 rounded-[14px] bg-[#f0efe9] px-3">
          <IcSearch size={16} className="text-[#77766f]" />
          <input
            value={q}
            onChange={(e) => updateQuery(e.target.value)}
            placeholder={s.home_search_placeholder}
            className="min-w-0 flex-1 bg-transparent text-[13px] font-medium text-[#181814] outline-none placeholder:text-[#9b998f]"
            {...bindTap<HTMLInputElement>(
              { kind: 'action', id: 'search.query.input' },
              { params: { value: q }, onTrigger: () => undefined },
            )}
          />
          {q && (
            <button
              type="button"
              {...bindTap<HTMLButtonElement>(
                { kind: 'action', id: 'search.query.clear' },
                { onTrigger: () => updateQuery('') },
              )}
              className="mt-pressable flex h-6 w-6 items-center justify-center rounded-full bg-[#181814]/[0.07]"
            >
              <IcClose size={13} className="text-[#77766f]" />
            </button>
          )}
        </div>
        </div>
        <div className="no-scrollbar mt-3 flex gap-2 overflow-x-auto pl-11">
          {filters.map((filter) => {
            const selected = activeFilter === filter.id;
            return (
              <button
                key={filter.id}
                type="button"
                {...bindTap<HTMLButtonElement>(
                  { kind: 'action', id: 'search.filter.select.option' },
                  { params: { filterId: filter.id }, onTrigger: () => updateFilter(filter.id) },
                )}
                className={`mt-pressable whitespace-nowrap rounded-full px-3 py-1.5 text-[10px] font-bold ${selected ? 'bg-[#181814] text-white' : 'border border-[#181814]/[0.08] bg-white text-[#77766f]'}`}
              >
                {filter.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* 内容 */}
      <div
        className="flex-1 overflow-y-auto"
        data-scroll-container="main"
        data-scroll-direction="vertical"
      >
        {q.trim() === '' ? (
          <div className="px-4 pt-6">
            <div className="text-[17px] font-black tracking-[-0.03em] text-[#181814]">{s.search_hot}</div>
            <div className="mt-1 text-[10px] text-[#929087]">{s.search_result_note}</div>
            <div className="flex flex-wrap gap-2">
              {MEITUAN_LITE_CONFIG.hotKeywords.map((kw) => (
                <button
                  key={kw}
                  type="button"
                  {...bindTap<HTMLButtonElement>(
                    { kind: 'action', id: 'search.hot.select.keyword' },
                    { params: { keywordId: kw }, onTrigger: () => updateQuery(kw) },
                  )}
                  className="mt-pressable mt-2 rounded-full border border-[#181814]/[0.07] bg-[#fffefa] px-3.5 py-2 text-[11px] font-semibold text-[#5f5e57]"
                >
                  {kw}
                </button>
              ))}
            </div>
          </div>
        ) : filtered.length === 0 ? (
          <div className="py-24 text-center text-sm text-[#99978e]">{s.empty}</div>
        ) : (
          <div className="pt-5">
            <div className="mb-3 flex items-end justify-between px-4">
              <div>
                <span className="block text-[17px] font-black tracking-[-0.03em] text-[#181814]">{s.search_results}</span>
                <span className="text-[10px] text-[#929087]">{s.search_result_count.replace('{0}', String(filtered.length))}</span>
              </div>
              <span className="text-[8px] font-bold tracking-[0.14em] text-[#aaa89f]">DEMO DATA</span>
            </div>
            {filtered.map((shop) => (
              <ShopCard
                key={shop.id}
                shop={shop}
                openProps={bindTap<HTMLButtonElement>('search.shop.open', { params: { shopId: shop.id } })}
              />
            ))}
          </div>
        )}
      </div>
    </div>
  );
};

export default SearchPage;
