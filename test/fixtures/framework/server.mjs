// A stand-in for a framework dev server: renders templates on every request (like PHP or a dev SSR).
import http from 'node:http';
import fs from 'node:fs';
const port = Number(process.argv[2]);
const render = (f) => fs.readFileSync(new URL(f, import.meta.url), 'utf8').replace(/\{\{\s*year\s*\}\}/g, '2026');
http
  .createServer((req, res) => {
    if (req.url === '/photo.png') {
      res.writeHead(200, { 'Content-Type': 'image/png' });
      return res.end(fs.readFileSync(new URL('./photo.png', import.meta.url)));
    }
    if (req.url === '/styles.css') {
      res.writeHead(200, { 'Content-Type': 'text/css' });
      return res.end(fs.readFileSync(new URL('./styles.css', import.meta.url)));
    }
    const view = req.url === '/about' ? './views/about.tpl' : './views/home.tpl';
    const html = render('./views/layout.tpl').replace('{{content}}', render(view)).replace('{{footer}}', render('./components/Footer.tpl'));
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(html);
  })
  .listen(port, '127.0.0.1');
