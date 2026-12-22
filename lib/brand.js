// The site's name, everywhere it appears. Change it in Render with SITE_NAME.
export const NAME = (process.env.SITE_NAME || 'Triangle').replace(/[<>&"'`\\]/g, '').trim() || 'Triangle';
