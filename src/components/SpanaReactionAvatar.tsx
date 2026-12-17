import React, { useState, useEffect } from 'react';
import { SPANA_REACTIONS, type SpanaReactionState } from '../utils/spanaReactions';

interface SpanaReactionAvatarProps {
  state: SpanaReactionState;
  size?: 'xs' | 'sm' | 'md' | 'lg';
  className?: string;
}

const SIZE_CLASSES: Record<'xs' | 'sm' | 'md' | 'lg', string> = {
  xs: 'w-5 h-5',
  sm: 'w-9 h-9',
  md: 'w-11 h-11',
  lg: 'w-13 h-13',
};

export const SpanaReactionAvatar: React.FC<SpanaReactionAvatarProps> = ({
  state,
  size = 'md',
  className = '',
}) => {
  const meta = SPANA_REACTIONS[state] || SPANA_REACTIONS.default;
  const [imgSrc, setImgSrc] = useState<string>(meta.src);

  useEffect(() => {
    setImgSrc(meta.src);
  }, [meta.src]);

  return (
    <img
      src={imgSrc}
      alt={meta.alt}
      referrerPolicy="no-referrer"
      onError={() => {
        if (imgSrc !== SPANA_REACTIONS.default.src) {
          setImgSrc(SPANA_REACTIONS.default.src);
        }
      }}
      className={`${SIZE_CLASSES[size]} rounded-full object-contain shrink-0 drop-shadow-xs select-none ${className}`}
    />
  );
};
