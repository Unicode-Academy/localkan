import { useState } from 'react';
import { Hammer, Play } from 'lucide-react';
import type { Card } from '@localkan/protocol';
import { api } from '../api.ts';
import { deriveTitle } from '../text.ts';
import type { ToastApi } from './Toasts.tsx';
import { DraftImages, useImageDraft } from './DraftImages.tsx';

/**
 * A question card's answer, turned into work: a new card that continues from the question.
 * Its agent gets the question and the whole answer as context, so only what to do with it
 * needs writing (or nothing: "do what the answer says").
 */
export function ActOnAnswer({ card, toasts }: { card: Card; toasts: ToastApi }) {
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const images = useImageDraft(toasts.error);
  const go = async (start: boolean) => {
    setBusy(true);
    try {
      const ask = text.trim();
      const created = await api.createCard(card.projectId, {
        title: ask ? deriveTitle(ask) : `Làm theo: ${card.title}`,
        prompt: ask || `Làm theo câu trả lời của thẻ hỏi "${card.title}".`,
        agent: card.agent,
        model: card.model,
        effort: card.effort,
        mode: 'act',
        parentCardId: card.id,
      });
      try {
        await images.upload(created.id);
      } catch (err) {
        toasts.error(`Đã tạo thẻ nhưng chưa tải được ảnh: ${(err as Error).message}`);
      }
      if (start) await api.start(created.id);
      setText('');
      images.clear();
      toasts.info(start ? 'Đã tạo thẻ và giao cho agent làm.' : 'Đã tạo thẻ trong To Do.');
      // Open the new card (board and phone layouts both follow `#/card/<id>`).
      location.hash = `#/card/${created.id}`;
    } catch (err) {
      toasts.error((err as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <section className="reopen act-on-answer">
      <div className="summary-head">Làm luôn từ câu trả lời</div>
      <p className="muted small">
        Tạo thẻ làm việc nối tiếp thẻ hỏi này: agent nhận câu hỏi và toàn bộ câu trả lời làm ngữ cảnh. Chỉ cần ghi muốn làm gì, bỏ trống thì agent làm
        theo câu trả lời.
      </p>
      <textarea
        value={text}
        onChange={(e) => setText(e.target.value)}
        onPaste={images.onPaste}
        rows={3}
        placeholder="Ví dụ: làm theo phương án 2, bỏ phần cache."
        aria-label="Muốn agent làm gì từ câu trả lời"
      />
      <DraftImages draft={images} onError={toasts.error} disabled={busy} />
      <div className="row wrap">
        <button className="btn primary" disabled={busy} onClick={() => go(true)}>
          <Play /> {busy ? 'Đang tạo…' : 'Giao cho agent làm'}
        </button>
        <button className="btn" disabled={busy} onClick={() => go(false)} title="Tạo thẻ trong To Do, chưa giao cho agent">
          <Hammer /> Chỉ tạo thẻ
        </button>
      </div>
    </section>
  );
}
