import { handleVercelRequest } from '../server/vercel-api.ts';

export const config = { maxDuration: 20 };

export default { fetch: handleVercelRequest };
