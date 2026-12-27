import { defineConfig } from 'tsdown'

export default defineConfig({
  entry: ['blockers.test.ts'],
  format: ['esm'],
  platform: 'node',
  target: 'node20',
  outDir: '../temp/test-dist',
  dts: false,
  clean: true,
  deps: { neverBundle: ['@deepseek-ai/dsh-tools'] },
})
