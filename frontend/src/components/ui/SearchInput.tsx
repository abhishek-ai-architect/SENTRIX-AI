import React, { useEffect, useState } from 'react';
import { Loader2, Search, X } from 'lucide-react';

interface SearchInputProps {
  value?: string;
  placeholder?: string;
  onChange: (value: string) => void;
  isLoading?: boolean;
  debounceMs?: number;
}

export const SearchInput: React.FC<SearchInputProps> = ({
  value = '',
  placeholder = 'Search telemetry, IPs, or indicators...',
  onChange,
  isLoading = false,
  debounceMs = 300,
}) => {
  const [localValue, setLocalValue] = useState(value);

  useEffect(() => {
    setLocalValue(value);
  }, [value]);

  useEffect(() => {
    const handler = setTimeout(() => {
      if (localValue !== value) {
        onChange(localValue);
      }
    }, debounceMs);

    return () => clearTimeout(handler);
  }, [localValue, debounceMs, onChange, value]);

  const handleClear = () => {
    setLocalValue('');
    onChange('');
  };

  return (
    <div className="relative flex items-center w-full max-w-md">
      <Search className="absolute left-3 w-4 h-4 text-neutral-400 pointer-events-none" />
      <input
        type="text"
        value={localValue}
        onChange={(e) => setLocalValue(e.target.value)}
        placeholder={placeholder}
        className="w-full bg-[#12151E] border border-white/[0.08] rounded-lg pl-9 pr-8 py-1.5 text-sm text-neutral-200 placeholder-neutral-500 focus:outline-none focus:border-indigo-500/50 focus:ring-1 focus:ring-indigo-500/40 transition-colors"
      />
      <div className="absolute right-2.5 flex items-center">
        {isLoading ? (
          <Loader2 className="w-3.5 h-3.5 animate-spin text-neutral-400" />
        ) : localValue ? (
          <button
            type="button"
            onClick={handleClear}
            className="text-neutral-400 hover:text-neutral-200 focus:outline-none"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        ) : null}
      </div>
    </div>
  );
};

