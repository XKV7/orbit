import { defineConfig } from 'vitest/config';
// 자동 채보 평가 도구 (사람 맵·음원이 필요해 평소 테스트에서는 빠짐) — 사용법은 progress.md
export default defineConfig({ test: { include: ['scripts/eval/*.eval.ts'], environment: 'node', testTimeout: 0 } });
