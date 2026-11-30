import type { ReactNode } from "react";

/** bottom sheet on phones, centered dialog on desktop */
export function Sheet({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  return (
    <div className="fixed inset-0 z-40 flex items-end bg-black/30 md:items-center md:justify-center" onClick={onClose}>
      <div className="safe-b max-h-[85vh] w-full overflow-y-auto rounded-t-3xl bg-paper p-5 md:max-w-lg md:rounded-3xl" onClick={(e) => e.stopPropagation()}>
        <div className="mb-4 flex items-center">
          <h2 className="text-lg font-medium">{title}</h2>
          <button type="button" onClick={onClose} className="ml-auto text-muted">
            關閉
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}
