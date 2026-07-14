import React from 'react';

interface FoodArtworkProps {
  emoji: string;
  color: string;
  className?: string;
  emojiClassName?: string;
  label?: string;
}

const FoodArtwork: React.FC<FoodArtworkProps> = ({
  emoji,
  color,
  className = '',
  emojiClassName = 'text-4xl',
  label,
}) => (
  <div
    className={`mt-food-art flex items-center justify-center ${className}`}
    style={{ '--food-color': color } as React.CSSProperties}
    aria-label={label}
    role={label ? 'img' : undefined}
    aria-hidden={label ? undefined : true}
  >
    <span className={`mt-food-emoji relative z-[1] ${emojiClassName}`}>{emoji}</span>
  </div>
);

export default FoodArtwork;
