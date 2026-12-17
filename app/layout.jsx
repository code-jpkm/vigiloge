import '@fontsource-variable/plus-jakarta-sans';
import '@fontsource/instrument-serif/400-italic.css';
import '@fontsource/poppins/300.css';
import '@fontsource/poppins/400.css';
import '@fontsource/poppins/500.css';
import '@fontsource/poppins/600.css';
import './globals.css';

export const metadata = {
  title: 'Vigilode',
  description: 'Every tonne watched, from weighbridge to weighbridge.',
  robots: { index: false, follow: false },
  manifest: '/manifest.webmanifest',
  icons: { icon: '/icon-192.png', apple: '/apple-touch-icon.png' },
  appleWebApp: { capable: true, title: 'Vigilode', statusBarStyle: 'black-translucent' },
};

export const viewport = { width: 'device-width', initialScale: 1, themeColor: '#1b1c18' };

// Dark glass is the default look. It is switched on before the first paint so the screen never flashes
// white; the driver's and the public pages (pass, photo, phone, delivery proof, watch link, tip form) stay
// light and plain because they are opened on cheap phones out in the sun.
const THEME = `(function(){var d=document.documentElement;try{if(/^\\/(p|s|d|pod|watch|tip)(\\/|$)/.test(location.pathname))return;if(localStorage.getItem('vgl_theme')!=='light')d.classList.add('glass');}catch(e){d.classList.add('glass');}
window.addEventListener('beforeprint',function(){if(d.classList.contains('glass')){d.classList.remove('glass');d.dataset.reglass='1';}});
window.addEventListener('afterprint',function(){if(d.dataset.reglass){d.classList.add('glass');delete d.dataset.reglass;}});})();`;

export default function RootLayout({ children }) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME }} />
      </head>
      <body>{children}</body>
    </html>
  );
}
