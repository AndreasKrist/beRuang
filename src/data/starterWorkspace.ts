import { starterContent } from '../../convex/starterContent';

/** The same first-visit content an online account gets. */
export const createStarterWorkspace = () => starterContent(Date.now());
