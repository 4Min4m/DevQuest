import { useState } from 'react';
import { ShareSheet, type ShareSheetProps } from '../components/ShareSheet';
import { actions, progressStore } from '../state';

/**
 * The share sheet as the app uses it (step 130): the name on the card and the Mastodon server are kept in this
 * browser's settings, so they are asked once. Everything else is the caller's: the card, the post text, the link.
 */
export function AchievementShare(props: Omit<ShareSheetProps, 'name' | 'onNameChange' | 'mastodon' | 'onMastodonChange'>) {
  const [name, setName] = useState(() => progressStore.getState().settings.displayName);
  const [mastodon] = useState(() => progressStore.getState().settings.mastodonServer);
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
    />
  );
}
