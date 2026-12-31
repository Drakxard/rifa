import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig(({ mode }) => {
  Object.assign(process.env,loadEnv(mode,process.cwd(),''));
  return {
  plugins: [react(), {
    name: 'local-api',
    configureServer(server) {
      server.middlewares.use('/api', async (req, res, next) => {
        try {
          const { default: handler } = await server.ssrLoadModule('/api/index.ts');
          await handler(req, res);
        } catch (error) { next(error as Error); }
      });
    },
  }],
  build: { target: 'es2018' },
  server: {
    fs: {deny:['.env','.env.*','**/signing/**','**/.vercel/**','**/.tools/**','**/.git/**']},
    watch: { ignored: ['**/.tools/**','**/android/**','**/signing/**','**/artifacts/**','**/test-results/**','**/playwright-report/**'] },
  },
};});
