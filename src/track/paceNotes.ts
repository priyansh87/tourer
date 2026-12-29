import type { PaceNote } from '../types';
import type { TrackSpline } from './spline';

function curvatureToSeverity(absCurv: number): 1 | 2 | 3 | 4 | 5 | 6 | 'hairpin' {
  if (absCurv >= 0.036) return 'hairpin';
  if (absCurv >= 0.027) return 1;
  if (absCurv >= 0.020) return 2;
  if (absCurv >= 0.014) return 3;
  if (absCurv >= 0.0095) return 4;
  if (absCurv >= 0.0065) return 5;
  return 6;
}

/**
 * Automatically analyzes spline curvature and wet zones to generate
 * clean, non-spammy rally pace notes with speed-friendly spacing.
 */
export function generatePaceNotes(track: TrackSpline): PaceNote[] {
  const notes: PaceNote[] = [];
  const samples = track.samples;
  const threshold = 0.0062;
  let id = 1;
  let i = 0;

  while (i < samples.length) {
    const s = samples[i];
    if (s.s < 25 || s.s > track.totalLength - 40) {
      i++;
      continue;
    }

    const absC = Math.abs(s.curvature);
    if (absC < threshold) {
      i++;
      continue;
    }

    const dir: 'left' | 'right' = s.curvature > 0 ? 'left' : 'right';
    const startIdx = i;
    let peakIdx = i;
    let peakAbs = absC;
    let wetCount = 0;

    while (i < samples.length) {
      const cur = samples[i];
      if (cur.s > track.totalLength - 25) break;
      const curAbs = Math.abs(cur.curvature);
      const sameDir = cur.curvature > 0 === (dir === 'left');
      if (!sameDir || curAbs < threshold * 0.65) break;
      if (curAbs > peakAbs) {
        peakAbs = curAbs;
        peakIdx = i;
      }
      if (cur.isWetZone) wetCount++;
      i++;
    }

    const endIdx = Math.min(samples.length - 1, i - 1);
    const startS = samples[startIdx].s;
    const endS = samples[endIdx].s;
    const length = endS - startS;

    // Filter tiny wobbles
    if (length < 18 && peakAbs < 0.015) {
      continue;
    }

    const severity = curvatureToSeverity(peakAbs);
    const cornerS = samples[peakIdx].s;
    const firstHalfAvg = peakAbs;
    const lateSample = samples[Math.min(endIdx, peakIdx + Math.floor((endIdx - peakIdx) * 0.5))];
    let modifier: PaceNote['modifier'];

    if (wetCount > 4) {
      modifier = 'WET';
    } else if (severity === 'hairpin' || severity === 1) {
      modifier = 'CAUTION';
    } else if (Math.abs(lateSample.curvature) > firstHalfAvg * 0.85 && length > 55) {
      modifier = 'TIGHTENS';
    } else if (Math.abs(lateSample.curvature) < firstHalfAvg * 0.45 && length > 60) {
      modifier = 'OPENS';
    }

    const dirWord = dir === 'left' ? 'LEFT' : 'RIGHT';
    const label =
      severity === 'hairpin'
        ? `HAIRPIN ${dirWord}`
        : `${severity} ${dirWord}`;

    // Merge if too close to previous note
    const prev = notes[notes.length - 1];
    if (prev && startS - prev.cornerS < 58) {
      if (peakAbs > 0.025 || prev.severity === 6 || prev.severity === 5) {
        prev.cornerS = cornerS;
        prev.endS = Math.max(prev.endS, endS);
        if (peakAbs > 0.036) {
          prev.direction = dir;
          prev.severity = 'hairpin';
          prev.label = `HAIRPIN ${dirWord}`;
          prev.modifier = wetCount > 4 ? 'WET' : 'CAUTION';
        }
      }
      continue;
    }

    notes.push({
      id: id++,
      triggerS: Math.max(0, startS - 75),
      cornerS,
      endS,
      direction: dir,
      severity,
      label,
      modifier,
    });
  }

  // Structural callouts for Beas River Bridge and Atal Tunnel
  if (track.bridgeRange.startS > 0) {
    notes.push({
      id: id++,
      triggerS: Math.max(0, track.bridgeRange.startS - 110),
      cornerS: track.bridgeRange.startS,
      endS: track.bridgeRange.endS,
      direction: 'hazard',
      severity: 5,
      label: 'BEAS BRIDGE',
      modifier: 'CAUTION',
    });
  }
  if (track.tunnelRange.startS > 0) {
    notes.push({
      id: id++,
      triggerS: Math.max(0, track.tunnelRange.startS - 130),
      cornerS: track.tunnelRange.startS,
      endS: track.tunnelRange.startS + 60,
      direction: 'hazard',
      severity: 6,
      label: 'ATAL TUNNEL',
      modifier: 'CAUTION',
    });
  }

  notes.sort((a, b) => a.cornerS - b.cornerS);
  return notes;
}

const activePaceNoteOut: { note: PaceNote | null; distanceM: number } = {
  note: null,
  distanceM: 0,
};

export function getActivePaceNote(
  notes: PaceNote[],
  currentS: number,
  speedMs: number
): { note: PaceNote | null; distanceM: number } {
  const lookahead = 62 + speedMs * 2.1;
  for (let i = 0; i < notes.length; i++) {
    const n = notes[i];
    if (currentS <= n.endS + 8 && n.cornerS - currentS <= lookahead) {
      activePaceNoteOut.note = n;
      activePaceNoteOut.distanceM = Math.max(0, Math.round(n.cornerS - currentS));
      return activePaceNoteOut;
    }
  }
  activePaceNoteOut.note = null;
  activePaceNoteOut.distanceM = 0;
  return activePaceNoteOut;
}
