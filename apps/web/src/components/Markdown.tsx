import { lazy, Suspense } from 'react';
import { reloadForNewVersion } from '../chunks.ts';

function PlainText({ text, className }: { text: string; className: string }) {
  return <div className={`${className} md-plain`}>{text}</div>;
}

// The renderer is loaded on first use. If it cannot be (a deploy replaced it under an open
// tab), the page reloads for the new version; meanwhile, or if that does not help, the text
// is shown as it is, so a card never turns blank.
const Rendered = lazy(() =>
  import('./MarkdownRender.tsx')
    .then((m) => m ?? { default: PlainText })
    .catch(() => (reloadForNewVersion() ? new Promise<never>(() => {}) : { default: PlainText })),
);

/** Text an agent wrote (report, question, answer, plan), shown as formatted Markdown. Until the
 *  renderer has loaded, the raw text is shown with its line breaks. */
export function Markdown({ text, className }: { text: string; className?: string }) {
  const cls = className ? `md ${className}` : 'md';
  return (
    <Suspense fallback={<div className={`${cls} md-plain`}>{text}</div>}>
      <Rendered text={text} className={cls} />
    </Suspense>
  );
}
