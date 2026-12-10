import type { Chart } from '../core/chart';

/**
 * 레벨 hitTime과 박 그리드에 맞춘 합성 비트 트랙 (킥·하이햇·베이스).
 * 순수 함수 — 샘플 배열만 만든다. AudioBuffer 변환은 호출 측에서.
 */
/** 합성 비트 길이 (표본 수) — 미리 버퍼를 만들어 넘길 때 */
export function synthBeatLength(chart: Chart, sampleRate = 44100): number {
  const last = chart.tiles[chart.tiles.length - 1];
  const endTime = last.time + (4 * 60) / last.bpm + 1;
  return Math.max(1, Math.ceil(endTime * sampleRate));
}

/** out을 주면 거기에 바로 쓴다 (AudioBuffer 채널 — 배열을 따로 만들고 복사하면 메모리를 두 배 썼다) */
export function synthBeatTrack(chart: Chart, sampleRate = 44100, out?: Float32Array): Float32Array {
  const tiles = chart.tiles;
  const last = tiles[tiles.length - 1];
  const outroBeats = 4;
  const len = synthBeatLength(chart, sampleRate);
  if (!out || out.length !== len) out = new Float32Array(len);
  else out.fill(0);

  // 박 그리드 (반 박 단위)
  const grid: { t: number; beat: number }[] = [];
  for (const tile of tiles) {
    const b0 = tile.beatPos;
    const b1 = tile.floor === last.floor ? b0 + outroBeats : b0 + tile.beats;
    for (let k = Math.ceil(b0 * 2 - 1e-9); k < b1 * 2 - 1e-9; k++) {
      const b = k / 2;
      const t = tile.time + ((b - b0) * 60) / tile.bpm;
      // 극단적으로 빠른 구간은 소리를 솎는다 (60ms 간격까지) — BPM 수백만 맵에서 멈추지 않게
      if (grid.length && t - grid[grid.length - 1].t < 0.06) continue;
      grid.push({ t, beat: b });
    }
  }

  let seed = 12345;
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296 - 0.5;
  };

  // 킥·하이햇은 모양이 늘 같아 한 번만 만들어 두고 더한다 (1만 타일 맵에서 매번 sin·exp를 계산하면 수 초 걸렸다)
  const kickWave = new Float32Array(Math.floor(0.28 * sampleRate));
  {
    let phase = 0;
    for (let i = 0; i < kickWave.length; i++) {
      const tt = i / sampleRate;
      const f = 45 + 110 * Math.exp(-tt * 28);
      phase += (2 * Math.PI * f) / sampleRate;
      const env = Math.exp(-tt * 9) * Math.min(1, i / 40);
      kickWave[i] = Math.sin(phase) * env + (i < 60 ? rand() * 0.3 * (1 - i / 60) : 0);
    }
  }
  const hatWave = new Float32Array(Math.floor(0.05 * sampleRate));
  {
    let prev = 0;
    for (let i = 0; i < hatWave.length; i++) {
      const w = rand();
      hatWave[i] = (w - prev) * Math.exp((-i / sampleRate) * 90); // 간단한 고역 통과
      prev = w;
    }
  }
  const add = (wave: Float32Array, t: number, amp: number) => {
    const s0 = Math.floor(t * sampleRate);
    const a = Math.max(0, -s0);
    const b = Math.min(wave.length, len - s0);
    for (let i = a; i < b; i++) out[s0 + i] += wave[i] * amp;
  };
  const kick = (t: number, amp: number) => add(kickWave, t, amp);
  const hat = (t: number, amp: number) => add(hatWave, t, amp);
  const bass = (t: number, dur: number, freq: number, amp: number) => {
    const s0 = Math.floor(t * sampleRate);
    const n = Math.floor(dur * sampleRate);
    let lp = 0;
    for (let i = 0; i < n; i++) {
      const idx = s0 + i;
      if (idx < 0 || idx >= len) continue;
      const tt = i / sampleRate;
      const saw = 2 * ((tt * freq) % 1) - 1;
      lp += (saw - lp) * 0.08;
      const env = Math.min(1, i / 200) * Math.exp(-tt * 3) * (i > n - 300 ? (n - i) / 300 : 1);
      out[idx] += lp * env * amp;
    }
  };

  const roots = [55, 55, 65.41, 49];
  // 박 그리드는 시각순 — 그 시각의 타일을 앞에서부터 따라간다 (타일마다 처음부터 찾으면 1만 타일 맵에서 십수 초 걸렸다)
  let ti = 0;
  for (const g of grid) {
    const isBeat = Math.abs(g.beat - Math.round(g.beat)) < 1e-6;
    hat(g.t, isBeat ? 0.12 : 0.2);
    if (isBeat) {
      const bar = Math.floor(g.beat / 4);
      while (ti + 1 < tiles.length && tiles[ti + 1].time <= g.t + 1e-9) ti++;
      const spb = 60 / (tiles[ti]?.bpm ?? last.bpm);
      bass(g.t, Math.min(0.45, spb * 0.9), roots[((bar % 4) + 4) % 4], 0.22);
    }
  }
  let lastKick = -Infinity;
  for (let i = 0; i < tiles.length; i++) {
    if (i > 0 && tiles[i].time === tiles[i - 1].time) continue; // midspin 중복
    // 아주 촘촘한 구간은 솎는다 (30ms 미만 간격은 들어도 구분이 안 된다)
    if (i < tiles.length - 1 && tiles[i].time - lastKick < 0.03) continue;
    lastKick = tiles[i].time;
    kick(tiles[i].time, i === tiles.length - 1 ? 1 : 0.8);
  }

  let peak = 0;
  for (let i = 0; i < len; i++) peak = Math.max(peak, Math.abs(out[i]));
  const k = peak > 0.95 ? 0.95 / peak : 1;
  if (k !== 1) for (let i = 0; i < len; i++) out[i] *= k;
  return out;
}
