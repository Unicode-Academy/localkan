import { Bot } from 'lucide-react';
import { AUTO_FINISHES, AUTO_FINISH_LABELS, type AutoFinish, type Card } from '@localkan/protocol';
import { api } from '../api.ts';
import type { ToastApi } from './Toasts.tsx';

/** What a card does when its agent reports success. */
export function AutoFinishSelect({ value, onChange, disabled = false }: { value: AutoFinish; onChange: (v: AutoFinish) => void; disabled?: boolean }) {
  return (
    <select value={value} onChange={(e) => onChange(e.target.value as AutoFinish)} disabled={disabled} aria-label="Khi agent xong">
      {AUTO_FINISHES.map((a) => (
        <option key={a} value={a}>
          Khi xong: {AUTO_FINISH_LABELS[a]}
        </option>
      ))}
    </select>
  );
}

export const AUTO_FINISH_HINT =
  'Không thay đổi gì thì thẻ tự đóng, không merge. Thẻ hỏi hoặc lập kế hoạch thì tự đóng và giữ câu trả lời. Gặp lỗi (CI lỗi, xung đột…) thì thẻ ở lại Review và bạn được báo.';

/** The card's auto-finish, changeable until it is done (saved at once). */
export function AutoFinishControl({ card, toasts }: { card: Card; toasts: ToastApi }) {
  if (card.status === 'done') return null;
  return (
    <div className="field auto-finish">
      <span className="field-label">
        <Bot /> Tự động khi agent xong
      </span>
      <AutoFinishSelect
        value={card.autoFinish}
        onChange={(autoFinish) => api.updateCard(card.id, { autoFinish }).catch((e: Error) => toasts.error(e.message))}
      />
      {card.autoFinish !== 'off' && <span className="muted small hint">{AUTO_FINISH_HINT}</span>}
    </div>
  );
}

/** A merge waiting for the PR's CI: say so, and let you take over. */
export function AutoFinishBanner({ card, toasts }: { card: Card; toasts: ToastApi }) {
  if (card.autoState !== 'waiting_ci' || card.status !== 'review') return null;
  return (
    <div className="banner info auto-banner">
      <Bot aria-hidden /> Đang chờ CI của Pull Request qua để tự merge.
      <button className="btn ghost small" onClick={() => api.updateCard(card.id, { autoFinish: 'off' }).catch((e: Error) => toasts.error(e.message))}>
        Thôi, để tôi review
      </button>
    </div>
  );
}
