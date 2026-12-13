import { defineConfig } from 'astro/config';
import node from '@astrojs/node';
import react from '@astrojs/react';
import tailwindcss from '@tailwindcss/vite';

const publicUrl = process.env.PUBLIC_SITE_URL;
const publicHost = publicUrl && URL.canParse(publicUrl) ? new URL(publicUrl).hostname : undefined;
const hosts = ['127.0.0.1', 'localhost', 'xn--pssy23gqgbz2d718b.com', 'v2.xn--pssy23gqgbz2d718b.com', publicHost].filter(Boolean);

export default defineConfig({
  output: 'server',
  integrations: [react()],
  vite: {
    plugins: [tailwindcss()],
    ssr: { noExternal: ['@dafeiyu/ui'] },
    resolve: { dedupe: ['react', 'react-dom'] },
  },
  adapter: node({ mode: 'standalone' }),
  trailingSlash: 'ignore',
  server: { host: '127.0.0.1', port: 4330 },
  security: { allowedDomains: [...new Set(hosts)].map((hostname) => ({ hostname })) },
});
