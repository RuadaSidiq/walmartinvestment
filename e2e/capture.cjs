// Captures the two front-page pictures from the running, seeded app: node e2e/capture.cjs
const { chromium } = require('playwright'); const fs = require('fs'); const path = require('path');
const root = path.join(__dirname, '..'), base = process.env.BASE_URL || 'http://localhost:4000';
const password = fs.readFileSync(root + '/.demo-credentials', 'utf8').match(/Customer password: (.+)/)[1];
(async () => {
  const b = await chromium.launch();
  const shot = async (viewport, open, file) => {
    const c = await b.newContext({ viewport, deviceScaleFactor: 2 });
    await c.request.post(base + '/api/login', { headers: { 'x-requested-with': 'crestfield' }, data: { email: 'kofi@demo.crestfield.example', password } });
    const p = await c.newPage(); await p.goto(base + await open(c)); await p.waitForLoadState('networkidle'); await p.waitForTimeout(400);
    const png = (await p.screenshot()).toString('base64');
    const webp = await p.evaluate(async src => { const i = new Image(); i.src = 'data:image/png;base64,' + src; await i.decode(); const k = document.createElement('canvas'); k.width = i.width; k.height = i.height; k.getContext('2d').drawImage(i, 0, 0); return k.toDataURL('image/webp', .86).split(',')[1]; }, png);
    fs.writeFileSync(root + '/web/public/shots/' + file, Buffer.from(webp, 'base64')); await c.close();
  };
  await Promise.all([
    shot({ width: 390, height: 780 }, async () => '/', 'home.webp'),
    shot({ width: 1280, height: 820 }, async c => '/portfolio/' + (await (await c.request.get(base + '/api/portfolio')).json()).investments.find(i => i.product === 'Monthly Income Plan').id, 'portfolio.webp'),
  ]);
  await b.close();
})();
