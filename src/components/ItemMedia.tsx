import { useState } from 'react';
import {
  Backpack,
  BookOpen,
  CreditCard,
  Glasses,
  KeyRound,
  Laptop,
  Package,
  Shirt,
  Wallet,
} from 'lucide-react';
import { isSafeImageUrl, type ItemCategory } from '../../shared/types.ts';

interface ItemMediaProps {
  src: string | null | undefined;
  alt: string;
  category: ItemCategory | string;
  title?: string;
  className?: string;
}

function getCategoryIcon(category: string) {
  switch (category) {
    case 'Electronics':
      return Laptop;
    case 'ID Cards & Documents':
      return CreditCard;
    case 'Wallets & Purses':
      return Wallet;
    case 'Bags & Backpacks':
      return Backpack;
    case 'Books & Stationery':
      return BookOpen;
    case 'Keys & Access Fobs':
      return KeyRound;
    case 'Accessories & Eyewear':
      return Glasses;
    case 'Clothing':
      return Shirt;
    default:
      return Package;
  }
}

export function ItemMedia({ src, alt, category, title, className = 'aspect-[4/3] w-full' }: ItemMediaProps) {
  const [failed, setFailed] = useState(false);
  const validSrc = !failed && isSafeImageUrl(src) ? src : null;

  if (validSrc) {
    return (
      <div className={`relative overflow-hidden bg-[#0F1A2E] ${className}`}>
        <img
          src={validSrc}
          alt={alt}
          referrerPolicy="no-referrer"
          loading="lazy"
          onError={() => setFailed(true)}
          className="h-full w-full object-cover transition-transform duration-300 ease-out"
        />
      </div>
    );
  }

  const Icon = getCategoryIcon(category);

  return (
    <div
      className={`relative flex flex-col items-center justify-center gap-2.5 overflow-hidden bg-gradient-to-br from-[#0F1A2E] via-[#12203A] to-[#0A1222] px-5 text-center ${className}`}
      role="img"
      aria-label={alt}
    >
      <Icon className="h-8 w-8 text-slate-400" strokeWidth={1.5} aria-hidden="true" />
      <p className="max-w-[20ch] truncate text-xs font-medium text-slate-300">
        {title || category}
      </p>
      <span className="text-[11px] text-slate-400">No photograph attached</span>
    </div>
  );
}
