import { defineConfig } from 'vite';

// `/relay` reaches the local Testnet relay (docs/relay.md) without CORS: the relay
// harness sends no CORS headers, and a page on another origin could not POST to it.
export default defineConfig({
    server: {
        proxy: {
            '/relay': {
                target: 'http://127.0.0.1:8787',
                changeOrigin: true,
                rewrite: path => path.replace(/^\/relay/, ''),
            },
        },
    },
});
