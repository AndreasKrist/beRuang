/** What a live card on the canvas points at. Kept apart from the editor so the canvas stays light. */
export interface DesignLink { designId: string; nodeId: string }

export function readDesignLink(metaJson?: string): DesignLink | null {
  try {
    const m = JSON.parse(metaJson ?? '') as Partial<DesignLink>;
    return typeof m.designId === 'string' && typeof m.nodeId === 'string' ? { designId: m.designId, nodeId: m.nodeId } : null;
  } catch {
    return null;
  }
}

export const pictureKey = (link: DesignLink): string => `card:${link.designId}:${link.nodeId}`;
