/**
 * Kreisrundes Initialen-Avatar-Badge mit deterministischem Farbton (`format.ts`).
 */
import React from 'react';
import {getAvatarTone, getInitials} from '../lib/format';

interface AvatarProps {
  name: string;
  size?: 'sm' | 'md' | 'lg';
  className?: string;
}

export const Avatar: React.FC<AvatarProps> = ({name, size = 'md', className = ''}) => {
  const sizeClass =
    size === 'sm'
      ? 'h-8 w-8 text-xs'
      : size === 'lg'
        ? 'h-11 w-11 text-sm'
        : 'h-10 w-10 text-xs';

  return (
    <div
      aria-hidden="true"
      className={`${sizeClass} ${getAvatarTone(name)} shrink-0 rounded-full flex items-center justify-center font-semibold tracking-tight select-none ${className}`}
    >
      {getInitials(name)}
    </div>
  );
};
