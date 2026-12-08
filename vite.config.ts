import { defineConfig, type Plugin } from 'vite';

/**
 * Inlines the bundled JS/CSS into index.html so that `dist/index.html`
 * can be opened directly from the file system (no server required).
 */
function singleFile(): Plugin {
  return {
    name: 'trace-of-frost-single-file',
    enforce: 'post',
    generateBundle(_opts, bundle) {
      const html = Object.values(bundle).find((f) => f.type === 'asset' && f.fileName.endsWith('.html'));
      if (!html || html.type !== 'asset') return;
      let src = String(html.source);
      for (const [name, file] of Object.entries(bundle)) {
        if (file.type === 'chunk' && file.isEntry) {
          const code = file.code.replace(/<\/script/gi, '<\/script');
          src = src.replace(new RegExp(`<script[^>]*src="[./]*${name}"[^>]*></script>`), () => `<script type="module">${code}</script>`);
          delete bundle[name];
        } else if (file.type === 'asset' && name.endsWith('.css')) {
          src = src.replace(new RegExp(`<link[^>]*href="[./]*${name}"[^>]*>`), () => `<style>${String(file.source)}</style>`);
          delete bundle[name];
        }
      }
      html.source = src;
    },
  };
}

export default defineConfig({
  base: './',
  plugins: [singleFile()],
  build: { target: 'es2022', assetsInlineLimit: 100000000, chunkSizeWarningLimit: 2000 },
});
