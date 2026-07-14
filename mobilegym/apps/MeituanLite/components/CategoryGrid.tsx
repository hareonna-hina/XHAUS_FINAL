import React from 'react';
import { HOME_CATEGORIES } from '../data';
import { useAppStrings } from '@/os/useAppStrings';
import { strings } from '../res/strings';
import { stringsEn } from '../res/strings.en';
import { useMeituanLiteGestures } from '../hooks/useMeituanLiteGestures';

/** 首页分类宫格（4×2），点击跳搜索页带关键词 */
const CategoryGrid: React.FC = () => {
  const s = useAppStrings(strings, stringsEn);
  const { bindTap } = useMeituanLiteGestures();

  return (
    <div className="px-4 pb-1 pt-4">
      <div className="mt-surface grid grid-cols-4 gap-x-1 gap-y-4 rounded-[22px] px-2 py-4">
        {HOME_CATEGORIES.map((cat) => {
          const Icon = cat.icon;
          const label = s[cat.name];
          return (
            <button
              key={cat.id}
              type="button"
              {...bindTap<HTMLButtonElement>('search.open', { params: { q: label } })}
              className="mt-pressable flex flex-col items-center gap-2 rounded-xl"
            >
              <span
                className="flex h-11 w-11 items-center justify-center rounded-[15px] text-[#181814] shadow-[inset_0_0_0_1px_rgba(24,24,20,0.05)]"
                style={{ background: `${cat.color}26` }}
              >
                <Icon size={21} strokeWidth={2.2} style={{ color: cat.color }} />
              </span>
              <span className="text-[11px] font-medium text-[#4f4e48]">{label}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
};

export default CategoryGrid;
