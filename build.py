"""Build app/index.html from src/index.src.html + src/words.txt + src/extra-words.txt. Run: python3 build.py"""
import re, pathlib
root = pathlib.Path(__file__).parent
s = (root / 'src/index.src.html').read_text()
words = sorted(w for w in {w for f in ('words', 'extra-words') for w in (root / f'src/{f}.txt').read_text().split()} if re.fullmatch('[a-z]{2,11}', w))
prev, out = '', []
for w in words:  # front coding: capital = letters shared with previous word (A=0), then the rest
    n = 0
    while n < min(len(prev), len(w)) and prev[n] == w[n]: n += 1
    out.append(chr(65 + n) + w[n:]); prev = w
ver = re.search(r"V = 'words-fighting-(\d+)'", (root / 'app/sw.js').read_text())[1]  # shown in Settings
s = s.replace('@@DICT@@', ''.join(out)).replace('@@VER@@', ver)
HEAD = '''<link rel="manifest" href="manifest.webmanifest"><link rel="apple-touch-icon" href="icon-180.png"><link rel="icon" href="icon-180.png">
<meta name="apple-mobile-web-app-capable" content="yes"><meta name="mobile-web-app-capable" content="yes">
<meta name="apple-mobile-web-app-title" content="Words Fighting"><meta name="apple-mobile-web-app-status-bar-style" content="black-translucent">'''
# Registers the service worker, looks for a new version on open and on return, and reloads into it between rounds.
SW = '''<script>if('serviceWorker' in navigator && location.protocol.startsWith('http')) {
  const sw = navigator.serviceWorker, had = !!sw.controller; let wait = 0;
  sw.addEventListener('controllerchange', () => { if (had && !wait) wait = setInterval(() => { if (window.canReload()) { clearInterval(wait); location.reload(); } }, 300); });
  sw.register('sw.js').then(r => document.addEventListener('visibilitychange', () => { if (!document.hidden) r.update().catch(() => {}); })).catch(() => {});
}</script>'''
(root / 'app/index.html').write_text(s.replace('<!--PWA-->', HEAD).replace('<!--SW-->', SW))
print(len(words), 'words; wrote app/index.html')
