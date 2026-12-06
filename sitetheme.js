const path = require('path');
module.exports = function setupSiteTheme(app, { requireAuth, requireAdmin, rootDir }) {
  const home = path.join(rootDir || __dirname, 'index.html');
  const settings = { theme: 'white', cover: 'b', options: { theme:['white'], cover:['b'] } };
  app.get(['/', '/index.html'], (req,res) => {
    res.set('Cache-Control','no-cache');
    res.sendFile(home);
  });
  app.get('/api/site-theme', (req,res) => res.json(settings));
  app.post('/api/admin/site-theme', requireAuth, requireAdmin, (req,res) => {
    const {theme,cover} = req.body || {};
    if ((theme && theme !== settings.theme) || (cover && cover !== settings.cover))
      return res.status(400).json({error:'홈 디자인은 화이트로 고정되어 있습니다.'});
    res.json({ok:true, ...settings});
  });
};
