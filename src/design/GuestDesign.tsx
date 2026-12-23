import { useMemo } from 'react';
import { createPortal } from 'react-dom';
import { connectCloud } from './cloud';
import { OpenDesign } from './DesignView';
import { DesignFiles } from './files';

interface Props { designId: string; shareToken: string; sessionToken: string; userId: string; onNotice: (text: string) => void; onClose: () => void }

/** The whole editor for someone who came in through a share link that allows editing. */
export default function GuestDesign({ designId, shareToken, sessionToken, userId, onNotice, onClose }: Props) {
  // Drafts are kept apart from the person's own designs: only this link can save them.
  const files = useMemo(() => new DesignFiles(`guest:${userId}`, connectCloud(sessionToken, shareToken)), [userId, sessionToken, shareToken]);
  return createPortal(<OpenDesign guest files={files} id={designId} focusNode={null} liveNodes={() => []} onNotice={onNotice} onClose={onClose} />, document.body);
}
