import type { Pt } from './geometry';

/** Where the ruler's 0 and 150 mm marks are in the sample. */
export const SAMPLE_RULER: [Pt, Pt] = [[250, 800], [250 + 660 * Math.cos(0.02), 800 + 660 * Math.sin(0.02)]];

/** Draws a fake bench photo (hammer plus a 150 mm ruler) so the app can be tried without a camera. */
export function samplePhoto(): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = 1600; c.height = 1000;
  const g = c.getContext('2d')!;
  const bg = g.createLinearGradient(0, 0, 1600, 1000);
  bg.addColorStop(0, '#ddd8cb'); bg.addColorStop(1, '#c2bcae');
  g.fillStyle = bg; g.fillRect(0, 0, 1600, 1000);
  const S = 4.4; // pixels per mm
  g.save();
  g.translate(800, 400); g.rotate(-0.07); g.scale(S, S);
  g.shadowColor = 'rgba(40,35,25,.35)'; g.shadowBlur = 14; g.shadowOffsetY = 8;
  g.fillStyle = '#a5632a'; // handle, pointing left
  g.beginPath(); g.moveTo(-150, -13); g.bezierCurveTo(-90, -19, -60, -10, 90, -9.5); g.lineTo(90, 9.5);
  g.bezierCurveTo(-60, 10, -90, 19, -150, 13); g.quadraticCurveTo(-156, 0, -150, -13); g.fill();
  g.fillStyle = '#4b5359'; // head
  g.beginPath(); g.moveTo(88, -14); g.lineTo(92, -38); g.lineTo(86, -42); g.lineTo(86, -56); g.lineTo(118, -56);
  g.lineTo(118, -42); g.lineTo(112, -38); g.lineTo(115, 14); g.quadraticCurveTo(113, 44, 100, 62);
  g.quadraticCurveTo(92, 44, 88, 14); g.closePath(); g.fill();
  g.restore();
  g.save();
  g.translate(250, 800); g.rotate(0.02);
  g.shadowColor = 'rgba(40,35,25,.3)'; g.shadowBlur = 6; g.shadowOffsetY = 3;
  g.fillStyle = '#f2d44c'; g.fillRect(-12, 0, 150 * S + 24, 110);
  g.shadowColor = 'transparent'; g.strokeStyle = g.fillStyle = '#222'; g.lineWidth = 2;
  g.font = '24px sans-serif'; g.textAlign = 'center';
  for (let mm = 0; mm <= 150; mm++) {
    const L = mm % 10 === 0 ? 40 : mm % 5 === 0 ? 28 : 18;
    g.beginPath(); g.moveTo(mm * S, 0); g.lineTo(mm * S, L); g.stroke();
    if (mm % 10 === 0) g.fillText(String(mm), mm * S, 66);
  }
  g.restore();
  return c;
}
