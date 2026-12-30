/** What the open form does when the browser goes Back or Forward. It returns true when the page has to stay as it is. */
export const backGuard: { current?: () => boolean } = {};
