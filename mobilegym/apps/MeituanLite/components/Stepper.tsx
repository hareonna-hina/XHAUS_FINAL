import React from 'react';
import { IcMinus, IcPlus } from '../res/icons';
import { useMeituanLiteGestures } from '../hooks/useMeituanLiteGestures';

interface StepperProps {
  qty: number;
  onDecrease: () => void;
  onIncrease: () => void;
  size?: 'sm' | 'md';
  productId: string;
  actionScope?: 'shop' | 'cart';
}

/** 数量增减步进器。qty=0 时只显示加号按钮。 */
const Stepper: React.FC<StepperProps> = ({ qty, onDecrease, onIncrease, productId, actionScope = 'shop', size = 'md' }) => {
  const { bindTap } = useMeituanLiteGestures();
  const dim = size === 'sm' ? { btn: 'h-6 w-6', icon: 12 } : { btn: 'h-7 w-7', icon: 14 };
  const addId = actionScope === 'cart' ? 'cart.product.increase' : 'shop.product.add';
  const decreaseId = actionScope === 'cart' ? 'cart.product.decrease' : 'shop.product.decrease';
  if (qty <= 0) {
    return (
      <button
        type="button"
        {...bindTap<HTMLButtonElement>(
          { kind: 'action', id: addId },
          { params: { productId }, stopPropagation: true, onTrigger: onIncrease },
        )}
        className="mt-pressable flex h-7 w-7 items-center justify-center rounded-full bg-[#181814] text-[#ffd22f] shadow-[0_5px_12px_rgba(24,24,20,0.18)]"
        aria-label="add"
      >
      <IcPlus size={15} strokeWidth={2.8} />
      </button>
    );
  }
  return (
    <div className="flex items-center gap-1.5">
      <button
        type="button"
        {...bindTap<HTMLButtonElement>(
          { kind: 'action', id: decreaseId },
          { params: { productId }, stopPropagation: true, onTrigger: onDecrease },
        )}
        className={`mt-pressable ${dim.btn} flex items-center justify-center rounded-full border border-[#d7d5cc] bg-white text-[#57564f]`}
        aria-label="decrease"
      >
        <IcMinus size={dim.icon} strokeWidth={3} />
      </button>
      <span className="min-w-[17px] text-center text-[13px] font-bold text-[#181814]">{qty}</span>
      <button
        type="button"
        {...bindTap<HTMLButtonElement>(
          { kind: 'action', id: addId },
          { params: { productId }, stopPropagation: true, onTrigger: onIncrease },
        )}
        className={`mt-pressable ${dim.btn} flex items-center justify-center rounded-full bg-[#181814] text-[#ffd22f] shadow-[0_4px_10px_rgba(24,24,20,0.14)]`}
        aria-label="increase"
      >
        <IcPlus size={dim.icon} strokeWidth={3} />
      </button>
    </div>
  );
};

export default Stepper;
