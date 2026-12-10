import { useRef, type ReactNode } from 'react';
import { SET_FILE_ACCEPT } from '../storage/setFile';

interface Props {
  onFile(file: File): void;
  className: string;
  disabled?: boolean;
  children: ReactNode;
}

/** A button that asks for a set file (made by Export on another device). */
export function ImportButton({ onFile, className, disabled, children }: Props) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <>
      <input
        ref={input}
        type="file"
        accept={SET_FILE_ACCEPT}
        hidden
        data-role="import-set"
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = '';
          if (file) onFile(file);
        }}
      />
      <button type="button" className={className} disabled={disabled} onClick={() => input.current?.click()}>
        {children}
      </button>
    </>
  );
}
