import { BANDS, BAND_RATE, envelopeOf, onsetSpan, onsetsOf, peaksOf, robustMax, type BandDef } from '../core/bands';

/**
 * 대역 필터 잇기: input → (고역 통과 ×2) → (저역 통과 ×2) → 돌려준 노드.
 * 두 번씩 거쳐 경계 밖 소리를 더 깎는다 (한 번이면 옆 대역 소리가 많이 샌다).
 */
export function bandChain(ctx: BaseAudioContext, input: AudioNode, b: BandDef): AudioNode {
  let node = input;
  const add = (type: BiquadFilterType, f: number) => {
    const q = ctx.createBiquadFilter();
    q.type = type;
    q.frequency.value = f;
    q.Q.value = 0.707;
    node.connect(q);
    node = q;
  };
  if (b.lo > 0) {
    add('highpass', b.lo);
    add('highpass', b.lo);
  }
  if (b.hi > 0) {
    add('lowpass', b.hi);
    add('lowpass', b.hi);
  }
  return node;
}

export interface BandData {
  /** 대역마다 피크 (초당 BAND_RATE개) */
  peaks: Float32Array[];
  /** 대역마다 줄 높이 기준 */
  scale: number[];
  /** 대역마다 소리 시작점 (초) */
  onsets: number[][];
}

/** 음원을 대역별로 나눠 피크·시작점을 구한다 (OfflineAudioContext, 대역마다 한 번 — 메모리를 적게). */
export async function analyzeBands(buf: AudioBuffer): Promise<BandData> {
  const sr = 22050;
  const len = Math.max(1, Math.ceil(buf.duration * sr));
  const peaks: Float32Array[] = [];
  const onsets: number[][] = [];
  for (const b of BANDS) {
    const off = new OfflineAudioContext(1, len, sr);
    const src = off.createBufferSource();
    src.buffer = buf;
    bandChain(off, src, b).connect(off.destination);
    src.start();
    const out = await off.startRendering();
    const ch = out.getChannelData(0);
    peaks.push(peaksOf(ch, sr, BAND_RATE));
    onsets.push(onsetsOf(envelopeOf(ch, sr, b.win, BAND_RATE), BAND_RATE, onsetSpan(b)));
  }
  return { peaks, scale: peaks.map((p) => robustMax(p)), onsets };
}

/**
 * 음역대별 음량(bandGains)대로 섞은 모노 소리 (표본율 sr) — 자동 채보를 꺼 둔 음역 없이 만들 때.
 * 켜진 대역마다 같은 필터(bandChain)를 거쳐 더한다 (재생할 때 들리는 소리와 같다).
 */
export async function mixBands(buf: AudioBuffer, gains: number[], sr = 22050): Promise<Float32Array> {
  const len = Math.max(1, Math.ceil(buf.duration * sr));
  const off = new OfflineAudioContext(1, len, sr);
  BANDS.forEach((b, i) => {
    if (!(gains[i] > 0)) return;
    const src = off.createBufferSource();
    src.buffer = buf;
    const g = off.createGain();
    g.gain.value = gains[i];
    bandChain(off, src, b).connect(g);
    g.connect(off.destination);
    src.start();
  });
  const out = await off.startRendering();
  return out.getChannelData(0);
}
