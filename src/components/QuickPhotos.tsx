import React from 'react';
import { useT } from '../i18n/translations';
import { useWorkspace } from '../store/WorkspaceContext';
import type { ShowToast } from '../types/workspace';
import { freeSpot } from '../utils/canvasGeometry';
import { useAddThings } from '../utils/useAddThings';

/** Photos for the Board from anywhere in the app: clicking this field opens the pictures of the device. */
export function QuickPhotos({ ref, spaceId, onOpen, onToast }: { ref: React.Ref<HTMLInputElement>; spaceId: string; onOpen: () => void; onToast: ShowToast }) {
  const tr = useT();
  const { state } = useWorkspace();
  const { addPhotos } = useAddThings(spaceId, (width, height, placed) => freeSpot([...state.canvasItems.filter((c) => c.spaceId === spaceId), ...placed], width, height), onToast);
  return (
    <input ref={ref} type="file" accept="image/*" multiple hidden onChange={(e) => {
      const files = Array.from(e.target.files ?? []);
      e.target.value = '';
      void addPhotos(files).then((added) => { if (added.length === files.length && added.length) onToast(tr('add.photosDone', { count: added.length }), onOpen, tr('settings.openImage')); });
    }} />
  );
}
