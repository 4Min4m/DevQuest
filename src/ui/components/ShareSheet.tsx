import { useEffect, useId, useRef, useState } from 'react';
import { ACHIEVEMENT_DISCLAIMER, SHARE_TARGETS, SITE_HOST as siteHost } from '../../config/site';
import { CardData, cardFileName, CardFormat, cardPng, FORMATS, MAX_CARD_NAME, paintCard } from './achievementCard';
import { Button } from './Button';
import { Modal } from './Modal';

/**
 * components.md §10: preview with a format switch, the name field (kept in this browser, never uploaded), Download
 * PNG, the post text with Copy, and text-only platform buttons (no third-party logos). The platform buttons are
 * plain links the visitor opens; nothing is sent by the app. "More…" opens the device's own share menu.
 */
export const FORMAT_LABEL: Record<CardFormat, string> = { landscape: '1200×627', square: '1080×1080', story: '1080×1920' };

export function defaultPostText(card: Pick<CardData, 'kicker' | 'title'>): string {
  return `${card.kicker}: “${card.title}”. ${ACHIEVEMENT_DISCLAIMER} ${siteHost}`;
}

function downloadBlob(name: string, blob: Blob) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export interface ShareSheetProps {
  open: boolean;
  onClose: () => void;
  card: Omit<CardData, 'name'>;
  /** The name on the card; the caller keeps it (in the browser only). */
  name: string;
  onNameChange: (name: string) => void;
  /** The page the post links to. */
  url: string;
  postText?: string;
  title?: string;
}

export function ShareSheet({ open, onClose, card, name, onNameChange, url, postText, title = 'Share this win' }: ShareSheetProps) {
  const [format, setFormat] = useState<CardFormat>('landscape');
  const [status, setStatus] = useState('');
  const canvas = useRef<HTMLCanvasElement>(null);
  const nameId = useId();
  const textId = useId();
  const text = postText ?? defaultPostText(card);
  const data: CardData = { ...card, name };

  useEffect(() => {
    if (!open) return;
    let live = true;
    // Fonts must be loaded before drawing, or the card falls back to system fonts.
    void document.fonts.ready.then(() => {
      if (live && canvas.current) paintCard(canvas.current, data, format);
    });
    return () => {
      live = false;
    };
  }, [open, format, name, card]);

  const copy = async (value: string, done: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setStatus(done);
    } catch {
      setStatus('Copying is blocked here. Select the text and copy it yourself.');
    }
  };
  const download = async () => {
    if (!canvas.current) return;
    await document.fonts.ready;
    paintCard(canvas.current, data, format);
    downloadBlob(cardFileName(data, format), await cardPng(canvas.current));
    setStatus('Image saved to your downloads.');
  };
  const canShare = typeof navigator !== 'undefined' && typeof navigator.share === 'function';
  const tone = card.tier === 3 ? card.island ?? 'devops' : card.tier === 4 ? 'warning' : undefined;
  const spec = FORMATS[format];

  return (
    <Modal open={open} onClose={onClose} title={title} className="dq-share" closeButton>
      <div className="dq-share__grid">
        <div className="dq-share__preview">
          <div className="dq-share__frame">
            <canvas
              ref={canvas}
              key={format}
              className={`dq-share__canvas dq-share__canvas--${format} dq-fade-in`}
              width={spec.width}
              height={spec.height}
              role="img"
              aria-label={`Card preview, ${FORMAT_LABEL[format]}: ${card.title}${name ? `, ${name}` : ''}`}
            />
          </div>
          <div className="dq-share__formats" role="radiogroup" aria-label="Format">
            {(Object.keys(FORMAT_LABEL) as CardFormat[]).map((f) => (
              <label key={f} className={f === format ? 'is-checked' : undefined}>
                <input type="radio" name="dq-card-format" value={f} checked={f === format} onChange={() => setFormat(f)} />
                {FORMAT_LABEL[f]}
              </label>
            ))}
          </div>
        </div>
        <div className="dq-share__controls">
          <div className="dq-field">
            <label htmlFor={nameId}>Name on card (optional)</label>
            <input id={nameId} value={name} maxLength={MAX_CARD_NAME} placeholder="Leave empty to stay anonymous" onChange={(e) => onNameChange(e.target.value)} />
            <span className="dq-field__help">Stays in this browser. Never uploaded.</span>
          </div>
          <Button size="lg" variant={tone ? 'context' : 'primary'} tone={tone} onClick={download}>
            Download image (PNG)
          </Button>
          <div className="dq-field">
            <span className="dq-field__label" id={textId}>
              Post text
            </span>
            <p className="dq-share__text" id={`${textId}-text`}>
              {text}
            </p>
            <div>
              <Button variant="ghost" size="sm" onClick={() => copy(text, 'Post text copied.')}>
                Copy text
              </Button>
            </div>
          </div>
          <div className="dq-field">
            <span className="dq-field__label">Open in</span>
            <div className="dq-share__targets">
              <Button variant="secondary" size="sm" href={SHARE_TARGETS.linkedin(url)} target="_blank" rel="noopener noreferrer">
                LinkedIn
              </Button>
              <Button variant="secondary" size="sm" href={SHARE_TARGETS.x(text, url)} target="_blank" rel="noopener noreferrer">
                X
              </Button>
              <Button variant="secondary" size="sm" onClick={() => copy(url, 'Link copied.')}>
                Copy link
              </Button>
              {canShare && (
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => {
                    navigator.share({ title: card.title, text, url }).catch(() => {});
                  }}
                >
                  More…
                </Button>
              )}
            </div>
          </div>
          <p className="dq-share__status" role="status">
            {status}
          </p>
        </div>
      </div>
    </Modal>
  );
}
