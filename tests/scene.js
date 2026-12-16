/**
 * tests/scene.js
 * PF.testScene(ctx, w, h): a photo-like test picture drawn in code (sky
 * gradient, sun glow, shaded sphere, mountains, textured field, a tree).
 * The sample doodle is flat and hard-edged, which hides how effects
 * behave on real photos (soft gradients, low contrast, grain); check new
 * or changed effects on both. Use ?src=photo on preview.html / gallery.html.
 */
window.PF = window.PF || {};
PF.testScene = function (x, w, h) {
  let g = x.createLinearGradient(0, 0, 0, h); g.addColorStop(0, '#3d6fb5'); g.addColorStop(0.55, '#c9dcef'); g.addColorStop(1, '#e8d9b8');
  x.fillStyle = g; x.fillRect(0, 0, w, h);
  g = x.createRadialGradient(w * 0.78, h * 0.2, 5, w * 0.78, h * 0.2, h * 0.35); g.addColorStop(0, 'rgba(255,250,220,1)'); g.addColorStop(1, 'rgba(255,240,200,0)');
  x.fillStyle = g; x.fillRect(0, 0, w, h);
  let r = 7; const R = () => (r = (r * 16807) % 2147483647) / 2147483647;
  x.fillStyle = '#5d6f86'; x.beginPath(); x.moveTo(0, h * 0.55);
  for (let i = 0; i <= 40; i++) x.lineTo(i / 40 * w, h * (0.36 + 0.12 * Math.sin(i * 0.7) + R() * 0.06));
  x.lineTo(w, h); x.lineTo(0, h); x.fill();
  g = x.createLinearGradient(0, h * 0.55, 0, h); g.addColorStop(0, '#6f8f3c'); g.addColorStop(1, '#2f4419');
  x.fillStyle = g; x.beginPath(); x.moveTo(0, h * 0.62); x.bezierCurveTo(w * 0.3, h * 0.5, w * 0.6, h * 0.7, w, h * 0.58); x.lineTo(w, h); x.lineTo(0, h); x.fill();
  for (let i = 0; i < 2500; i++) { const yy = h * 0.6 + R() * h * 0.4; x.fillStyle = 'rgba(' + (30 + R() * 60 | 0) + ',' + (60 + R() * 70 | 0) + ',20,0.5)'; x.fillRect(R() * w, yy, 2, 4 + (yy / h) * 8); }
  g = x.createRadialGradient(w * 0.36, h * 0.5, h * 0.02, w * 0.4, h * 0.56, h * 0.2); g.addColorStop(0, '#ffd9c2'); g.addColorStop(0.5, '#c0573a'); g.addColorStop(1, '#3a120a');
  x.fillStyle = g; x.beginPath(); x.arc(w * 0.4, h * 0.56, h * 0.18, 0, 7); x.fill();
  x.fillStyle = '#3b2a1c'; x.fillRect(w * 0.12, h * 0.35, w * 0.018, h * 0.35);
  for (let i = 0; i < 26; i++) { x.fillStyle = 'rgba(' + (20 + R() * 40 | 0) + ',' + (60 + R() * 60 | 0) + ',30,0.85)'; x.beginPath(); x.arc(w * 0.13 + (R() - 0.5) * w * 0.13, h * 0.3 + (R() - 0.5) * h * 0.2, h * (0.03 + R() * 0.04), 0, 7); x.fill(); }
};
