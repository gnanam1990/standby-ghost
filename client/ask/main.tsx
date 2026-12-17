import './privateRenderer';
import { createRoot } from 'react-dom/client';
import { AskPanel } from './AskPanel';

/*
 * Entry of the Ask island on review.html. review.js resolves who is reading
 * (a room seat, the owner, or a public demo) and announces it; the island
 * uses the same take id and token for its own read-only questions.
 */

interface ReviewContext {
  takeId: string;
  token: string | null;
}

function mount(ctx: ReviewContext) {
  const host = document.getElementById('ask-root');
  const section = document.getElementById('ask-section');
  if (!host || !section || host.dataset.mounted) return;
  host.dataset.mounted = 'true';
  section.hidden = false;
  createRoot(host).render(<AskPanel takeId={ctx.takeId} token={ctx.token} />);
}

document.addEventListener('sg:review-ready', (e) => mount((e as CustomEvent<ReviewContext>).detail));
// If review.js finished first, ask it to announce again.
document.dispatchEvent(new CustomEvent('sg:ask-ready'));
