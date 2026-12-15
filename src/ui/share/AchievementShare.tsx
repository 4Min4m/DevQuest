import { useEffect, useState } from 'react';
import { countEvent } from '../../counter';
import { ShareSheet, type ShareSheetProps } from '../components/ShareSheet';
import { actions, progressStore } from '../state';

/**
 * The share sheet as the app uses it (step 130): the name on the card and the Mastodon server are kept in this
 * browser's settings, so they are asked once. Everything else is the caller's: the card, the post text, the link.
 */
export function AchievementShare(props: Omit<ShareSheetProps, 'name' | 'onNameChange' | 'mastodon' | 'onMastodonChange'>) {
  const [name, setName] = useState(() => progressStore.getState().settings.displayName);
  const [mastodon] = useState(() => progressStore.getState().settings.mastodonServer);
  // Usage counting (step 134): a card made (its tier), and where it went.
  useEffect(() => {
    if (props.open) countEvent('card-created', `tier-${props.card.tier}`);
  }, [props.open, props.card.tier]);
  return (
    <ShareSheet
      {...props}
      name={name}
      onNameChange={(n) => {
        setName(n);
        actions().setSetting('displayName', n);
      }}
      mastodon={mastodon}
      onMastodonChange={(server) => actions().setSetting('mastodonServer', server)}
      onShared={(where) => countEvent('card-shared', where)}
    />
  );
}
