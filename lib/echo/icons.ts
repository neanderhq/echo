/** The product's own mark in the browser tab. `public/favicon.ico` answers browsers that ask for it by name. */
export const productIcons = {
  icon: [{ url: '/icon.svg', type: 'image/svg+xml', sizes: 'any' }, ...[16, 32, 48].map(size => ({ url: `/icon-${size}.png`, type: 'image/png', sizes: `${size}x${size}` }))],
  apple: [{ url: '/icon-180.png', type: 'image/png', sizes: '180x180' }],
};
