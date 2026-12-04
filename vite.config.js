import { fileURLToPath } from 'node:url';

const here = (path) => fileURLToPath(new URL(path, import.meta.url));

export default {
  root: here('./days/kokedama'),
  base: './',
  publicDir: false,
  resolve: { alias: [{ find: /^\/shared\//, replacement: here('./shared/') }] },
  worker: { format: 'es' },
  build: { outDir: here('./dist'), emptyOutDir: true, target: 'es2022' },
};
