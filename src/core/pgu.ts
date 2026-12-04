/**
 * 원작(얼음과 불의 춤) 커뮤니티 난이도 체계 PGU: P1~P20 → G1~G20 → U1~U20 (60단계, U20이 가장 어려움).
 * 레벨에는 1~60 번호로 저장한다 (`LevelMeta.pgu`, 0·없음 = 미정).
 */
export const PGU_MAX = 60;
export const PGU_TIERS = ['P', 'G', 'U'] as const;

/** 1~60 → 'P1'…'U20', 그 밖은 null */
export function pguLabel(n: number | undefined | null): string | null {
  if (!n || !Number.isFinite(n) || n < 1 || n > PGU_MAX) return null;
  const k = Math.round(n) - 1;
  return `${PGU_TIERS[Math.floor(k / 20)]}${(k % 20) + 1}`;
}

/** 'P1'·'g12'·'U20' → 1~60, 아니면 0 */
export function pguFromLabel(s: string): number {
  const m = /^\s*([PGU])\s*(\d{1,2})\s*$/i.exec(s);
  if (!m) return 0;
  const lv = Number(m[2]);
  if (lv < 1 || lv > 20) return 0;
  return PGU_TIERS.indexOf(m[1].toUpperCase() as (typeof PGU_TIERS)[number]) * 20 + lv;
}

/** 단계 색: P 하늘색 · G 금색 · U 붉은 보라 (같은 단계 안에서는 높을수록 진하게) */
export function pguColor(n: number | undefined | null): string {
  const l = pguLabel(n);
  if (!l) return '#8a8fa3';
  const k = ((Math.round(n!) - 1) % 20) / 19;
  const tier = l[0];
  const light = 72 - 22 * k;
  if (tier === 'P') return `hsl(195 85% ${light}%)`;
  if (tier === 'G') return `hsl(45 95% ${light}%)`;
  return `hsl(330 80% ${light}%)`;
}
