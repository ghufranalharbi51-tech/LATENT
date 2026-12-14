import { handleVercelRequest } from '../server/vercel-api.ts';

export const config = { maxDuration: 60 };

export default { fetch: handleVercelRequest };
