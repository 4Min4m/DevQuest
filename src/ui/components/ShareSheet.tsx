import { useEffect, useId, useRef, useState } from 'react';
import { mastodonServer, SHARE_TARGETS } from '../../config/site';
import { CardData, cardFileName, CardFormat, cardPng, FORMATS, MAX_CARD_NAME, paintCard, postText } from './achievementCard';

export { postText };
import { Button } from './Button';
import { Modal } from './Modal';

/**
 * components.md §10: preview with a format switch, the name field (kept in this browser, never uploaded), Download
 * PNG, the post text with Copy, and text-only platform buttons (no third-party logos). The platform buttons are
 * plain links the visitor opens; nothing is sent by the app. Mastodon asks for the visitor's server once. "More…"
 * opens the device's own share menu, with the card image where the device can share files.
 */
export const FORMAT_LABEL: Record<CardFormat, string> = { landscape: '1200×627', square: '1080×1080', story: '1080×1920' };

export function defaultPostText(card: Pick<CardData, 'kicker' | 'title'>): string {
  return postText(`${card.kicker}: “${card.title}”.`);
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
  /** The visitor's Mastodon server (a host); the caller keeps it, in the browser only. */
  mastodon?: string;
  onMastodonChange?: (server: string) => void;
  /** Told where the card went: a platform (`linkedin`, `x`…), `download`, `copy-text`, `copy-link` or `device` (step 134). */
  onShared?: (where: string) => void;
}

export function ShareSheet({ open, onClose, card, name, onNameChange, url, postText, title = 'Share this win', mastodon = '', onMastodonChange, onShared }: ShareSheetProps) {
  const [format, setFormat] = useState<CardFormat>('landscape');
  const [status, setStatus] = useState('');
  const canvas = useRef<HTMLCanvasElement>(null);
  const nameId = useId();
  const textId = useId();
  const serverId = useId();
  const [server, setServer] = useState(mastodon);
  const [askServer, setAskServer] = useState(false);
  const [serverDraft, setServerDraft] = useState(mastodon);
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
    onShared?.('download');
  };
  const canShare = typeof navigator !== 'undefined' && typeof navigator.share === 'function';
  /** The device's share menu: with the card image where files can be shared, else the text and link. */
  const shareMore = async () => {
    const withLink = `${text} ${url}`;
    try {
      if (canvas.current && typeof navigator.canShare === 'function') {
        await document.fonts.ready;
        paintCard(canvas.current, data, format);
        const file = new File([await cardPng(canvas.current)], cardFileName(data, format), { type: 'image/png' });
        if (navigator.canShare({ files: [file] })) {
          await navigator.share({ files: [file], title: card.title, text: withLink });
          onShared?.('device');
          return;
        }
      }
      await navigator.share({ title: card.title, text, url });
      onShared?.('device');
    } catch {
      // Cancelled, or the device refused: nothing to do.
    }
  };
  const saveServer = () => {
    const host = mastodonServer(serverDraft);
    if (!host) {
      setStatus('That does not look like a server address, e.g. mastodon.social.');
      return;
    }
    setServer(host);
    setAskServer(false);
    setStatus('');
    onMastodonChange?.(host);
    onShared?.('mastodon');
    window.open(SHARE_TARGETS.mastodon(host, text, url), '_blank', 'noopener,noreferrer');
  };
  const ext = { target: '_blank', rel: 'noopener noreferrer' } as const;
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
              <Button variant="ghost" size="sm" onClick={() => copy(text, 'Post text copied.').then(() => onShared?.('copy-text'))}>
                Copy text
              </Button>
            </div>
          </div>
          <div className="dq-field">
            <span className="dq-field__label">Open in</span>
            <div className="dq-share__targets">
              <Button variant="secondary" size="sm" href={SHARE_TARGETS.linkedin(url)} {...ext} onClick={() => onShared?.('linkedin')}>
                LinkedIn
              </Button>
              <Button variant="secondary" size="sm" href={SHARE_TARGETS.x(text, url)} {...ext} onClick={() => onShared?.('x')}>
                X
              </Button>
              <Button variant="secondary" size="sm" href={SHARE_TARGETS.bluesky(text, url)} {...ext} onClick={() => onShared?.('bluesky')}>
                Bluesky
              </Button>
              <Button variant="secondary" size="sm" href={SHARE_TARGETS.reddit(text, url)} {...ext} onClick={() => onShared?.('reddit')}>
                Reddit
              </Button>
              {server ? (
                <Button variant="secondary" size="sm" href={SHARE_TARGETS.mastodon(server, text, url)} {...ext} onClick={() => onShared?.('mastodon')}>
                  Mastodon
                </Button>
              ) : (
                <Button variant="secondary" size="sm" aria-expanded={askServer} aria-controls={serverId} onClick={() => setAskServer((v) => !v)}>
                  Mastodon…
                </Button>
              )}
              <Button variant="secondary" size="sm" href={SHARE_TARGETS.telegram(text, url)} {...ext} onClick={() => onShared?.('telegram')}>
                Telegram
              </Button>
              <Button variant="secondary" size="sm" href={SHARE_TARGETS.whatsapp(text, url)} {...ext} onClick={() => onShared?.('whatsapp')}>
                WhatsApp
              </Button>
              <Button variant="secondary" size="sm" onClick={() => copy(url, 'Link copied.').then(() => onShared?.('copy-link'))}>
                Copy link
              </Button>
              {canShare && (
                <Button variant="secondary" size="sm" onClick={() => void shareMore()}>
                  More…
                </Button>
              )}
            </div>
            {(askServer || server) && (
              <div className="dq-share__server" id={serverId}>
                {askServer ? (
                  <form
                    className="dq-share__server-form"
                    onSubmit={(e) => {
                      e.preventDefault();
                      saveServer();
                    }}
                  >
                    <label htmlFor={`${serverId}-input`}>Your Mastodon server</label>
                    <div className="dq-share__server-row">
                      <input
                        id={`${serverId}-input`}
                        value={serverDraft}
                        placeholder="mastodon.social"
                        autoComplete="off"
                        spellCheck={false}
                        onChange={(e) => setServerDraft(e.target.value)}
                      />
                      <Button size="sm" type="submit">
                        Open
                      </Button>
                    </div>
                    <span className="dq-field__help">Remembered in this browser only.</span>
                  </form>
                ) : (
                  <span className="dq-field__help">
                    Mastodon opens on {server}.{' '}
                    <Button
                      variant="text"
                      size="sm"
                      onClick={() => {
                        setServerDraft(server);
                        setServer('');
                        setAskServer(true);
                      }}
                    >
                      Change server
                    </Button>
                  </span>
                )}
              </div>
            )}
          </div>
          <p className="dq-share__status" role="status">
            {status}
          </p>
        </div>
      </div>
    </Modal>
  );
}
